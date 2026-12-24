"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPersonCeoEnrichmentCheckpointService
} = require("../person/ceo/person-ceo-enrichment-checkpoint-service.js");

test("person CEO checkpoint persists bounded reusable stages", async () => {
  let checkpointData = null;
  const context = {
    checkpointData,
    checkpoint: async (patch) => {
      checkpointData = { ...(checkpointData || {}), ...patch };
      context.checkpointData = checkpointData;
    }
  };
  const service = createPersonCeoEnrichmentCheckpointService({
    context,
    taskId: "job_1",
    inputRevision: "revision_1",
    now: () => "2026-08-11T00:00:00.000Z"
  });
  await service.save("planned", { researchPlan: { version: 1 } });
  await service.save("sources_collected", {
    publicInfo: {
      pages: [{ url: "https://example.test", rawText: "x".repeat(9000) }],
      usablePages: [{ url: "https://example.test", rawText: "x".repeat(9000) }]
    }
  });

  assert.equal(checkpointData.personCeoEnrichment.nextStep, "facts_extracted");
  assert.equal(checkpointData.personCeoEnrichment.artifacts.publicInfo.pages[0].rawText.length, 8000);
  const resumed = createPersonCeoEnrichmentCheckpointService({
    context,
    taskId: "job_1",
    inputRevision: "revision_1"
  });
  assert.equal(resumed.restoreArtifact("researchPlan", "planned").version, 1);
  assert.equal(resumed.restoreArtifact("publicInfo", "sources_collected").pages.length, 1);
});

test("person CEO checkpoint rejects incompatible input revisions and retains failure metadata", async () => {
  const writes = [];
  const context = {
    checkpointData: {
      personCeoEnrichment: {
        version: 1,
        designVersion: "person-ceo-enrichment-v2",
        taskId: "job_1",
        inputRevision: "old",
        completedStages: ["sources_collected"],
        artifacts: { publicInfo: { pages: [{ url: "stale" }] } }
      }
    },
    checkpoint: async (patch) => writes.push(patch)
  };
  const service = createPersonCeoEnrichmentCheckpointService({
    context,
    taskId: "job_1",
    inputRevision: "new",
    now: () => "2026-08-11T00:00:00.000Z"
  });

  assert.equal(service.restoreArtifact("publicInfo", "sources_collected"), null);
  await service.saveFailure(new Error("crawler unavailable"), { retryCount: 2, nextStep: "sources_collected" });
  assert.equal(writes[0].personCeoEnrichment.stage, "failed");
  assert.equal(writes[0].personCeoEnrichment.failureReason, "crawler unavailable");
  assert.equal(writes[0].personCeoEnrichment.retryCount, 2);
  assert.equal(writes[0].personCeoEnrichment.nextStep, "sources_collected");
});

test("person CEO search checkpoint restores completed units and coalesces concurrent calls", async () => {
  let checkpointData = null;
  const context = {
    checkpoint: async (patch) => {
      checkpointData = { ...(checkpointData || {}), ...patch };
      context.checkpointData = checkpointData;
    }
  };
  const metadata = {
    context, taskId: "job_search", inputRevision: "input_1",
    modelRevision: "model_1", searchRuntimeRevision: "search_1"
  };
  const service = createPersonCeoEnrichmentCheckpointService(metadata);
  let calls = 0;
  const action = async () => {
    calls += 1;
    await new Promise((resolve) => setImmediate(resolve));
    return { pages: [{ url: "https://example.test", rawHtml: "discarded", rawText: "body" }] };
  };
  const [first, second] = await Promise.all([
    service.runSearchUnit({ provider: "test", query: "Ada" }, action),
    service.runSearchUnit({ provider: "test", query: "Ada" }, action)
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(first, second);
  assert.equal(first.pages[0].rawHtml, undefined);

  const resumed = createPersonCeoEnrichmentCheckpointService({ ...metadata, context });
  const restored = await resumed.runSearchUnit(
    { provider: "test", query: "Ada" },
    async () => assert.fail("completed unit must not dispatch again")
  );
  assert.equal(restored.pages[0].url, "https://example.test");
});

test("person CEO search checkpoint persists attempts before dispatch and bounds retries", async () => {
  const context = {
    checkpointData: null,
    checkpoint: async (patch) => {
      context.checkpointData = { ...(context.checkpointData || {}), ...patch };
    }
  };
  const metadata = { context, taskId: "job_retry", inputRevision: "input_1" };
  let calls = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const service = createPersonCeoEnrichmentCheckpointService(metadata);
    await assert.rejects(service.runSearchUnit({ query: "retry" }, async () => {
      calls += 1;
      throw new Error("temporary search failure");
    }), /temporary search failure/);
  }
  const exhausted = createPersonCeoEnrichmentCheckpointService(metadata);
  await assert.rejects(
    exhausted.runSearchUnit({ query: "retry" }, async () => { calls += 1; }),
    (error) => error.code === "PERSON_SEARCH_BUDGET_EXHAUSTED"
  );
  assert.equal(calls, 2);
  const [unit] = Object.values(context.checkpointData.personCeoEnrichment.searchUnits);
  assert.equal(unit.attempts, 2);
  assert.equal(unit.status, "retryable");
});

test("person CEO search checkpoint does not dispatch after unconfirmed reservation", async () => {
  const context = { checkpoint: async () => ({ ok: false, error: "storage unavailable" }) };
  const service = createPersonCeoEnrichmentCheckpointService({
    context, taskId: "job_unconfirmed", inputRevision: "input_1"
  });
  let called = false;
  await assert.rejects(service.runSearchUnit({ query: "blocked" }, async () => {
    called = true;
  }), /storage unavailable/);
  assert.equal(called, false);
  assert.deepEqual(service.current().searchUnits, {});
});

test("person CEO checkpoint invalidates only stages affected by runtime revisions", async () => {
  const context = {
    checkpoint: async (patch) => {
      context.checkpointData = { ...(context.checkpointData || {}), ...patch };
    }
  };
  const base = { context, taskId: "job_revision", inputRevision: "input_1" };
  const first = createPersonCeoEnrichmentCheckpointService({
    ...base, modelRevision: "model_1", searchRuntimeRevision: "search_1"
  });
  await first.save("planned", { researchPlan: { id: "plan" }, queryPlan: [{ query: "Ada" }] });
  await first.runSearchUnit({ query: "Ada" }, async () => ({ pages: [{ url: "saved" }] }));
  await first.save("sources_collected", { publicInfo: { pages: [{ url: "saved" }], usablePages: [] } });
  await first.save("facts_extracted", { candidateResult: { facts: ["old"] } });

  const modelChanged = createPersonCeoEnrichmentCheckpointService({
    ...base, modelRevision: "model_2", searchRuntimeRevision: "search_1"
  });
  assert.equal(modelChanged.restoreArtifact("publicInfo", "sources_collected").pages[0].url, "saved");
  assert.equal(modelChanged.restoreArtifact("candidateResult", "facts_extracted"), null);
  await modelChanged.runSearchUnit({ query: "Ada" }, async () => assert.fail("search result should survive model change"));

  const searchChanged = createPersonCeoEnrichmentCheckpointService({
    ...base, modelRevision: "model_2", searchRuntimeRevision: "search_2"
  });
  assert.equal(searchChanged.restoreArtifact("researchPlan", "planned").id, "plan");
  assert.equal(searchChanged.restoreArtifact("publicInfo", "sources_collected"), null);
  assert.deepEqual(searchChanged.current().searchUnits, {});
});
