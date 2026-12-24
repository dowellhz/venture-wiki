"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanySearchService } = require("../crawler/us-search-service.js");
const {
  createUsCompanyEnrichmentModelRuntimeService
} = require("../us-company/enrichment-model-runtime-service.js");
const {
  createUsCompanyEnrichmentSearchCheckpointService
} = require("../us-company/enrichment-search-checkpoint-service.js");
const {
  createUsCompanyOwnedEnrichmentRunner
} = require("../us-company/enrichment-owned-execution-service.js");

function createRepository(candidate) {
  let current = structuredClone(candidate);
  return {
    current: () => structuredClone(current),
    repository: {
      findById: async id => current.id === id ? structuredClone(current) : null,
      save: async (next, { expectedRevision } = {}) => {
        if (Number(expectedRevision) !== Number(current.workflowRevision || 0)) {
          return { ok: false, code: "US_CANDIDATE_REVISION_CONFLICT" };
        }
        current = { ...structuredClone(next), workflowRevision: Number(current.workflowRevision || 0) + 1 };
        return { ok: true, candidate: structuredClone(current) };
      }
    }
  };
}

function openSearchCheckpoint(context, revision = "search-runtime-1") {
  const service = createUsCompanyEnrichmentSearchCheckpointService({
    context,
    taskId: context.radarBusinessTaskId,
    searchRuntimeRevision: revision,
    now: () => "2026-09-30T00:00:00.000Z"
  });
  return { run: service.run };
}

test("US enrichment restores confirmed Bing units from the candidate runtime after service reconstruction", async () => {
  const fixture = createRepository({
    id: "candidate-search-1",
    workflowRevision: 4,
    enrichmentStatus: "running",
    enrichmentRunId: "attempt-1",
    enrichmentAttempts: 1
  });
  let fetchCalls = 0;
  const search = createUsCompanySearchService({ fetchImpl: async () => {
    fetchCalls += 1;
    return {
      ok: true,
      text: async () => '<li class="b_algo"><h2><a href="https://adaptive.ai/">Adaptive AI</a></h2></li>'
    };
  } });
  const queries = [{ key: "overview", query: "Adaptive AI company" }];
  const config = { scope: "us_company_radar", directBingBaseUrl: "https://www.bing.com" };

  const firstExecution = await createUsCompanyEnrichmentModelRuntimeService({ repository: fixture.repository })
    .prepare(fixture.current());
  assert.equal(firstExecution.ok, true);
  const first = await search.fetchConfiguredSearchResult("Adaptive AI", queries, {
    maxSearchPages: 1,
    searchCheckpoint: openSearchCheckpoint(firstExecution.context)
  }, config);
  assert.equal(first.pages[0].url, "https://adaptive.ai/");
  assert.equal(fetchCalls, 1);

  const persisted = fixture.current().enrichmentModelExecution.checkpointData.usCompanyEnrichmentSearch;
  assert.equal(Object.keys(persisted.units).length, 1);
  assert.equal(Object.values(persisted.units)[0].status, "completed");

  const secondExecution = await createUsCompanyEnrichmentModelRuntimeService({ repository: fixture.repository })
    .prepare(fixture.current());
  const restored = await search.fetchConfiguredSearchResult("Adaptive AI", queries, {
    maxSearchPages: 1,
    searchCheckpoint: openSearchCheckpoint(secondExecution.context)
  }, config);
  assert.equal(restored.pages[0].url, "https://adaptive.ai/");
  assert.equal(fetchCalls, 1);
});

test("US enrichment retries only the failed search unit and enforces its cumulative attempt limit", async () => {
  let checkpointData = {};
  const context = () => ({
    radarBusinessTaskId: "us-company-enrichment:candidate-search-2",
    checkpointData: structuredClone(checkpointData),
    checkpoint: async patch => {
      checkpointData = { ...checkpointData, ...structuredClone(patch) };
      return { ok: true };
    }
  });
  let calls = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const service = createUsCompanyEnrichmentSearchCheckpointService({
      context: context(),
      taskId: "us-company-enrichment:candidate-search-2",
      searchRuntimeRevision: "runtime-1"
    });
    await assert.rejects(service.run({ provider: "BingDirect", query: "broken" }, async () => {
      calls += 1;
      throw new Error("HTTP 503");
    }), /HTTP 503/);
  }
  const exhausted = createUsCompanyEnrichmentSearchCheckpointService({
    context: context(),
    taskId: "us-company-enrichment:candidate-search-2",
    searchRuntimeRevision: "runtime-1"
  });
  await assert.rejects(
    exhausted.run({ provider: "BingDirect", query: "broken" }, async () => { calls += 1; }),
    error => error.code === "US_ENRICHMENT_SEARCH_BUDGET_EXHAUSTED"
  );
  assert.equal(calls, 2);
});

test("US enrichment invalidates search units when the public runtime revision changes", async () => {
  let checkpointData = {};
  function context() {
    return {
      checkpointData: structuredClone(checkpointData),
      checkpoint: async patch => {
        checkpointData = { ...checkpointData, ...structuredClone(patch) };
        return { ok: true };
      }
    };
  }
  let calls = 0;
  const run = async revision => createUsCompanyEnrichmentSearchCheckpointService({
    context: context(),
    taskId: "us-company-enrichment:candidate-search-3",
    searchRuntimeRevision: revision
  }).run({ provider: "BingDirect", query: "Adaptive AI" }, async () => ({ call: ++calls }));

  assert.deepEqual(await run("runtime-1"), { call: 1 });
  assert.deepEqual(await run("runtime-1"), { call: 1 });
  assert.deepEqual(await run("runtime-2"), { call: 2 });
});

test("owned enrichment injects the durable search checkpoint and keeps later model checkpoint state", async () => {
  let checkpointData = {};
  let searchCalls = 0;
  const target = {
    id: "candidate-search-4",
    enrichmentStatus: "running",
    enrichmentRunId: "attempt-1",
    enrichmentAttempts: 1
  };
  const prepareEnrichmentExecution = async () => ({
    ok: true,
    context: {
      radarBusinessTaskId: "us-company-enrichment:candidate-search-4",
      checkpointData: structuredClone(checkpointData),
      checkpoint: async patch => {
        checkpointData = { ...checkpointData, ...structuredClone(patch) };
        return { ok: true };
      }
    },
    currentCandidate: () => structuredClone(target),
    saveEnrichmentCheckpoint: async () => ({ ok: true }),
    commit: async candidate => ({ ok: true, candidate })
  });
  const enrichmentService = {
    enrichCandidate: async (candidate, context) => {
      const page = await context.searchCheckpoint.run({
        operation: "hydrate-public-page-v1",
        url: "https://adaptive.ai/about"
      }, async () => ({ text: `page-${++searchCalls}`, url: "https://adaptive.ai/about" }));
      assert.equal(page.text, "page-1");
      assert.equal((await context.checkpoint({ modelResult: { ok: true } })).ok, true);
      assert.equal(context.checkpointData.usCompanyEnrichmentSearch.units
        && Object.keys(context.checkpointData.usCompanyEnrichmentSearch.units).length, 1);
      assert.deepEqual(context.checkpointData.modelResult, { ok: true });
      return { ...candidate, nameEn: "Adaptive AI", sourceEvidence: [] };
    }
  };
  const runner = createUsCompanyOwnedEnrichmentRunner({
    enrichmentService,
    prepareEnrichmentExecution,
    getSearchRuntimeRevision: () => "runtime-1"
  });

  await runner.run(target, [], {});
  await runner.run(target, [], {});
  assert.equal(searchCalls, 1);
});
