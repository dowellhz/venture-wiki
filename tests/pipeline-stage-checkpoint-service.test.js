"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");

function checkpointWith(write) {
  return createPipelineStageCheckpointService({
    namespace: "test", taskId: "job", designVersion: "1", promptVersion: "1",
    stages: ["sources", "draft"], context: { checkpoint: write }
  });
}

test("checkpoint failed persistence never advances reusable stages and allows explicit retry", async () => {
  let outcome = "throw";
  const service = checkpointWith(async () => {
    if (outcome === "throw") throw new Error("storage unavailable");
    return outcome === "conflict" ? { ok: false, conflict: true } : { ok: true };
  });
  await assert.rejects(service.save("sources", { text: "evidence" }), /storage unavailable/);
  assert.equal(service.restore("sources"), null);
  outcome = "conflict";
  await assert.rejects(service.save("sources", { text: "evidence" }), { code: "conflict" });
  assert.deepEqual(service.current().completedStages, []);
  outcome = "ok";
  await service.save("sources", { text: "evidence" });
  assert.equal(service.restore("sources").text, "evidence");
});

test("checkpoint concurrent saves serialize persisted snapshots without losing stages", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const written = [];
  const service = checkpointWith(async (patch) => {
    written.push(structuredClone(patch.test));
    if (written.length === 1) await gate;
    return { ok: true };
  });
  const first = service.save("sources", { text: "evidence" });
  const second = service.save("draft", { text: "body" });
  await Promise.resolve();
  assert.equal(written.length, 1);
  assert.deepEqual(service.current().completedStages, []);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(written[1].completedStages, ["sources", "draft"]);
  assert.equal(written[1].artifactsByStage.sources.text, "evidence");
});

test("checkpoint storage Result failures preserve previously durable work", async () => {
  let fail = false;
  const service = checkpointWith(async () => fail ? { ok: false, error: "disk full" } : { ok: true });
  await service.save("sources", { text: "evidence" });
  fail = true;
  await assert.rejects(service.save("draft", { text: "body" }), /disk full/);
  assert.deepEqual(service.current().completedStages, ["sources"]);
  assert.equal(service.restore("draft"), null);
});

test("checkpoint queued saves cannot overtake a failed prerequisite write", async () => {
  let writes = 0;
  const service = checkpointWith(async () => {
    writes += 1;
    if (writes === 1) throw new Error("prerequisite write failed");
    return { ok: true };
  });
  const results = await Promise.allSettled([
    service.save("sources", { text: "evidence" }),
    service.save("draft", { text: "body" })
  ]);
  assert.deepEqual(results.map((result) => result.status), ["rejected", "rejected"]);
  assert.equal(writes, 1);
  assert.deepEqual(service.current().completedStages, []);
  await service.save("sources", { text: "evidence" });
  assert.equal(writes, 2);
});

test("pipeline checkpoint saves versioned artifacts and resumes compatible stages", async () => {
  let checkpointData = {};
  const context = {
    checkpointData,
    checkpoint: async (patch) => {
      checkpointData = { ...checkpointData, ...patch };
      context.checkpointData = checkpointData;
    }
  };
  const options = {
    context,
    namespace: "workflow",
    taskId: "job-1",
    inputRevision: "input-1",
    modelRevision: "model-1",
    designVersion: "design-1",
    promptVersion: "prompt-1",
    stages: ["sources", "draft", "quality"],
    now: () => "2026-08-11T00:00:00.000Z"
  };
  const service = createPipelineStageCheckpointService(options);
  await service.save("sources", { sources: [{ id: "s1" }] });

  assert.equal(checkpointData.workflow.nextStep, "draft");
  const resumed = createPipelineStageCheckpointService(options);
  assert.equal(resumed.canResumeExternalState(), true);
  assert.deepEqual(resumed.restore("sources"), { sources: [{ id: "s1" }] });
  await resumed.saveFailure(new Error("model unavailable"), { retryCount: 2 });
  assert.equal(checkpointData.workflow.failureReason, "model unavailable");
  assert.equal(checkpointData.workflow.nextStep, "draft");
});

test("pipeline checkpoint rejects stale versions and hashes binary input by content", () => {
  const revision = buildPipelineInputRevision({ filename: "a.pdf", dataBase64: "YWJj" });
  assert.equal(revision, buildPipelineInputRevision({ dataBase64: "YWJj", filename: "a.pdf" }));
  assert.notEqual(revision, buildPipelineInputRevision({ filename: "a.pdf", dataBase64: "eHl6" }));
  const service = createPipelineStageCheckpointService({
    context: {
      checkpointData: {
        workflow: {
          version: 1,
          taskId: "job-1",
          inputRevision: "old",
          modelRevision: "model-1",
          designVersion: "design-1",
          promptVersion: "prompt-1",
          completedStages: ["draft"],
          artifactsByStage: { draft: { report: { id: "stale" } } }
        }
      }
    },
    namespace: "workflow",
    taskId: "job-1",
    inputRevision: "new",
    modelRevision: "model-1",
    designVersion: "design-1",
    promptVersion: "prompt-1"
  });
  assert.equal(service.restore("draft"), null);
  assert.equal(service.canResumeExternalState(), false);
});

test("strict checkpoint acknowledgment refuses void and preserves explicit lease errors", async () => {
  let acknowledgment;
  const context = { checkpoint: async () => acknowledgment };
  const checkpoint = createPipelineStageCheckpointService({ context, requireConfirmation: true,
    namespace: "strict", taskId: "task", designVersion: "1", promptVersion: "1", stages: ["done"] });
  await assert.rejects(checkpoint.save("done", { value: "body" }), { code: "checkpoint_persistence_failed" });
  assert.equal(checkpoint.restore("done"), null);
  acknowledgment = { ok: false, code: "JOB_EXECUTION_LEASE_LOST", error: "lost lease", retryable: false };
  await assert.rejects(checkpoint.save("done", { value: "body" }), { code: "JOB_EXECUTION_LEASE_LOST", retryable: false });
  assert.equal(context.checkpointData, undefined);
  acknowledgment = { ok: true };
  await checkpoint.save("done", { value: "body" });
  assert.equal(checkpoint.restore("done").value, "body");
  assert.throws(() => createPipelineStageCheckpointService({ context: {}, requireConfirmation: true, namespace: "strict" }), /persistence callback/);
});
