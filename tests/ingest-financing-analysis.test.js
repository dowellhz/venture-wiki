"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { completeFinancingAnalysis } = require("../ingest/ingest-financing-analysis.js");
const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
function fixture(fault) {
  let durable, searches = 0, analyses = 0;
  const retained = [];
  const deps = {
    maybeSupplementNewCompanyFinancing: async ({ material }) => {
      searches++; material.text += " supplemental evidence";
      return { changed: true, supplementText: "supplemental evidence", pages: [{ url: "https://example.test/evidence" }] };
    }, analyzeDraftStep: { analyzeAndBuildDraft: async ({ sourceId, draftId, context, material }) => {
      analyses++; assert.equal(context.restrictAnalysisToTargetFields, true);
      assert.match(material.text, /supplemental evidence/);
      return { source: { id: sourceId }, draft: { id: draftId, sourceIds: [sourceId], sections: { 本轮融资: "updated" } } };
    } },
    retainGeneratedResults: async results => retained.push(structuredClone(results[0])),
    timeCompanyGeneration: async (_a, _b, _c, _d, run) => run(), audit: { record: async () => {} }
  };
  const run = (overrides = {}) => completeFinancingAnalysis({
    state: {}, repo: {}, material: { title: "Acme", text: "base", path: "https://example.test/base" },
    sourceId: "source", options: { executionLease: { jobId: "job", leaseId: "current" } },
    analysisResult: { source: { id: "source" }, draft: { id: "draft", sourceIds: ["source"], sections: { 本轮融资: "initial" } } },
    context: { companyGenerationBudget: { expired: () => false, snapshot: () => ({}) } }, restored: Boolean(durable),
    resume: { checkpointKey: "material", checkpointManager: createIngestCheckpointManager({ checkpointData: durable,
      checkpoint: async patch => {
        durable = structuredClone(patch);
        if (fault === patch.ingestMaterials.material.financingSupplementStage.status) { fault = ""; throw new Error("lost response after durable checkpoint"); }
        return { ok: true };
      } }) }, ...overrides
  }, deps);
  return { run, retained, counts: () => ({ searches, analyses }), data: () => durable };
}
test("financing resumes saved search material without repeating search and keeps draft identity", async () => {
  const f = fixture("searched");
  await assert.rejects(f.run(), /lost response/);
  assert.deepEqual(f.counts(), { searches: 1, analyses: 0 });
  const result = await f.run({ options: { executionLease: { jobId: "job", leaseId: "renewed" } } });
  assert.equal(result.draft.id, "draft"); assert.equal(result.source.id, "source");
  assert.deepEqual(f.counts(), { searches: 1, analyses: 1 });
});
test("financing resumes saved targeted analysis without rewriting the initial body", async () => {
  const f = fixture("analyzed");
  await assert.rejects(f.run(), /lost response/);
  const before = f.retained.length;
  const result = await f.run();
  assert.equal(result.draft.sections.本轮融资, "updated");
  assert.deepEqual(f.counts(), { searches: 1, analyses: 1 });
  assert.deepEqual(f.retained.slice(before).map(item => item.draft.sections.本轮融资), ["updated"]);
});
test("financing refuses changed inputs and corrupt saved material before retaining or model calls", async () => {
  const f = fixture("searched"); await assert.rejects(f.run(), /lost response/);
  await assert.rejects(f.run({ material: { title: "Acme", text: "changed", path: "https://example.test/base" } }), { code: "FINANCING_ANALYSIS_CHECKPOINT_CONFLICT" });
  f.data().ingestMaterials.material.financingSupplementStage.material.text = "corrupt";
  await assert.rejects(f.run(), { code: "FINANCING_ANALYSIS_CHECKPOINT_CONFLICT" });
  assert.deepEqual(f.counts(), { searches: 1, analyses: 0 }); assert.equal(f.retained.length, 0);
});
test("unconfirmed search checkpoint stops targeted generation", async () => {
  const f = fixture();
  const manager = createIngestCheckpointManager({ checkpoint: async () => ({ ok: false, error: "storage unavailable" }) });
  await assert.rejects(f.run({ resume: { checkpointKey: "material", checkpointManager: manager } }), /storage unavailable/);
  assert.deepEqual(f.counts(), { searches: 1, analyses: 0 });
});
