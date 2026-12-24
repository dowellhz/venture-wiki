"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runWorkerJob } = require("../ingest/ingest-worker-job-runtime.js");
for (const type of ["material-vector-index", "entry-search-index"]) {
  test(`${type} receives only confirmed budget context`, async () => {
    const original = { jobId: "job", executionLease: { leaseId: "lease" } };
    const prepared = { ...original, radarBusinessTaskId: "original-business", modelCallBudget: {} };
    let calls = 0;
    const run = async options => { calls++; assert.equal(options.context, prepared); return { ok: true }; };
    const runtime = { indexModelBudgetContextService: { prepare: async (job, context) => {
      assert.equal(job.id, "job"); assert.equal(context, original); return { ok: true, context: prepared };
    } }, runMaterialVectorIndexJob: run, entrySearchIndexService: { indexEntry: run } };
    assert.equal((await runWorkerJob({ job: { id: "job", type, payload: { entryId: "entry", sourceId: "source" } }, context: original, runtime })).ok, true);
    assert.equal(calls, 1);
  });
  test(`${type} cannot generate after budget preparation fails or is absent`, async () => {
    const run = () => assert.fail("no model or index execution");
    const runtime = { runMaterialVectorIndexJob: run, entrySearchIndexService: { indexEntry: run } };
    const input = { job: { id: "job", type }, context: {}, runtime };
    await assert.rejects(runWorkerJob(input), { code: "INDEX_MODEL_BUDGET_UNAVAILABLE" });
    runtime.indexModelBudgetContextService = { prepare: async () => ({ ok: false, code: "INDEX_MODEL_BUDGET_OWNER_CHANGED", error: "owner changed" }) };
    await assert.rejects(runWorkerJob(input), { code: "INDEX_MODEL_BUDGET_OWNER_CHANGED" });
  });
}
