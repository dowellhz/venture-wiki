"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { executeMarkdownModelRequest } = require("../ai/markdown-model-checkpoint-request.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
function fixture({ persist } = {}) {
  let saved = {}, ledger, fetches = 0;
  const request = (patch = {}) => ({ config: { model: "m", baseUrl: "https://example.test", provider: "fixture" }, apiKey: "key",
    operation: "markdown_polish", messages: [{ role: "system", content: "prompt" }, { role: "user", content: "body" }], temperature: 0.1,
    recordUsage: async () => {}, tracePrompt: async () => {}, traceResponse: async () => {},
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ text: "complete paid body", usage: { total_tokens: 10 } }) }; },
    parseResponse: body => body.text,
    context: { radarBusinessTaskId: "task", modelCallOutputTokenLimit: 128,
      modelCallBudget: createModelCallBudgetService({ taskId: "task", attemptId: `attempt-${fetches}`, policy: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 }, checkpoint: ledger,
        saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }),
      checkpointData: structuredClone(saved), checkpoint: async value => {
        if (persist) return persist(value); saved = { ...saved, ...structuredClone(value) }; return { ok: true };
      } }, ...patch });
  return { request, saved: () => saved, fetches: () => fetches, ledger: () => structuredClone(ledger) };
}
test("Markdown model response restores without spending exhausted original budget", async () => {
  const f = fixture(); const first = await executeMarkdownModelRequest(f.request()); const ledger = f.ledger();
  const restored = await executeMarkdownModelRequest(f.request({ apiKey: "rotated" }));
  assert.equal(restored.value, first.value); assert.equal(restored.replayed, true); assert.equal(f.fetches(), 1); assert.deepEqual(f.ledger(), ledger);
  for (const patch of [{ operation: "markdown_summary" }, { modelRequestUrl: () => "https://other.test" }, { config: { model: "new" } }, { temperature: 0.5 }]) {
    await assert.rejects(executeMarkdownModelRequest(f.request(patch)), { code: "MODEL_BUDGET_EXHAUSTED" });
  }
  assert.equal(f.fetches(), 1);
});
test("corrupt Markdown checkpoint never permits a replacement paid call", async () => {
  const f = fixture(); await executeMarkdownModelRequest(f.request());
  Object.values(f.saved())[0].artifactsByStage.response.result.value = null;
  await assert.rejects(executeMarkdownModelRequest(f.request()), { code: "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" }); assert.equal(f.fetches(), 1);
});
test("unconfirmed Markdown result save retains text and exposes warning", async () => {
  const f = fixture({ persist: async () => ({ ok: false, error: "storage unavailable" }) }); const request = f.request();
  assert.equal((await executeMarkdownModelRequest(request)).value, "complete paid body");
  assert(request.context.modelCallWarnings.some(warning => warning.code === "MARKDOWN_MODEL_CHECKPOINT_UNCONFIRMED")); assert.equal(f.fetches(), 1);
});
test("confirmed result can be read after credentials disappear without making a new request", async () => {
  const f = fixture(); await executeMarkdownModelRequest(f.request());
  assert.equal((await executeMarkdownModelRequest(f.request({ apiKey: "" }))).value, "complete paid body"); assert.equal(f.fetches(), 1);
});
