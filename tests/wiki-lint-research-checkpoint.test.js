const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintResearchCheckpoint } = require("../quality/wiki-lint-research-checkpoint.js");

function fixture() {
  const plan = { findingId: "f", targetId: "e", title: "公司", strategy: "web_research" };
  const context = { modelCallBudget: {}, radarBusinessTaskId: "business", researchConfigRevision: "config-v1", checkpointData: {},
    checkpoint: async () => ({ ok: true }) };
  const result = { ok: true, bundle: { ...plan, status: "succeeded", sources: [{ text: "evidence" }], urls: [] } };
  return { plan, context, result, input: { context, plan, queries: [{ query: "公司" }], limits: { maxPages: 5 } } };
}

test("research checkpoints reject wrong ownership, malformed and oversized artifacts", async () => {
  const { input, result } = fixture();
  const checkpoint = createWikiLintResearchCheckpoint(input);
  for (const bad of [{ ...result, bundle: { ...result.bundle, targetId: "other" } },
    { ...result, bundle: { ...result.bundle, sources: [] } },
    { ...result, bundle: { ...result.bundle, sources: [{ text: "x".repeat(262144) }] } }]) {
    await assert.rejects(checkpoint.save(bad));
    assert.equal(checkpoint.restore(), null);
  }
  await checkpoint.save(result);
  assert.deepEqual(checkpoint.restore(), result);
  checkpoint.restore().bundle.sources[0].text = "local edit";
  assert.equal(checkpoint.restore().bundle.sources[0].text, "evidence");
});

test("failed research saves diagnostics without a completed stage and requires confirmed persistence", async () => {
  const { input, context, result } = fixture();
  const checkpoint = createWikiLintResearchCheckpoint(input);
  const failure = { ok: false, error: "no-research-sources", bundle: { ...result.bundle, status: "failed", sources: [] } };
  await checkpoint.save(failure);
  assert.equal(checkpoint.restore(), null);
  assert.deepEqual(context.checkpointData.wikiLintResearch.completedStages, []);
  assert.equal(context.checkpointData.wikiLintResearch.partialByStage.researched.result.error, "no-research-sources");
  context.checkpoint = async () => undefined;
  await assert.rejects(checkpoint.save(result), /checkpoint/);
  assert.equal(checkpoint.restore(), null);
  assert.throws(() => createWikiLintResearchCheckpoint({ ...input, context: { ...context, researchConfigRevision: "" } }), /配置版本/);
});
