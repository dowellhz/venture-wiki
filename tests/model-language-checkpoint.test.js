"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createModelLanguageService } = require("../ai/model-language-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const english = "Company provides enterprise software and services. ".repeat(80);
function fixture({ saveFails = false } = {}) {
  let saved = {}, ledger, calls = 0;
  const service = createModelLanguageService({
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    isAbortError: error => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.test/v1/chat/completions", parseJsonObject: JSON.parse,
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 10 },
      choices: [{ message: { content: JSON.stringify({ translatedText: "公司提供企业软件服务。", text: "公司提供企业软件服务。" }) } }]
    }) }; }
  });
  function context(extra = {}) {
    return { jobId: "original", modelCallOutputTokenLimit: 128,
      checkpointData: structuredClone(saved), checkpoint: async patch => {
        if (saveFails) throw new Error("checkpoint unavailable");
        saved = { ...saved, ...structuredClone(patch) }; return { ok: true };
      },
      modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: `attempt-${calls}`,
        policy: { maxCalls: 2, maxTokens: 40000, maxDurationMs: 60000 }, checkpoint: ledger,
        saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }), ...extra };
  }
  const config = { model: "m", provider: "fixture", baseUrl: "https://model.test" };
  return { service, context, config, calls: () => calls, ledger: () => structuredClone(ledger), saved: () => saved };
}
test("source and field translations restore independently after restart with exhausted call and time budgets", async () => {
  const f = fixture();
  const source = context => f.service.translateModelInputToChineseIfNeeded({ modelInput: english, context, config: f.config });
  const field = context => f.service.translateGeneratedCompanyTextIfNeeded({ text: english, fieldName: "核心业务", context, config: f.config });
  assert.equal((await source(f.context())).translated, true);
  assert.equal(await field(f.context()), "公司提供企业软件服务。");
  const ledger = f.ledger();
  const expired = { companyGenerationBudget: { remainingMs: () => 0 } };
  assert.equal((await source(f.context(expired))).text, "公司提供企业软件服务。");
  assert.equal(await field(f.context(expired)), "公司提供企业软件服务。");
  assert.equal(f.calls(), 2); assert.deepEqual(f.ledger(), ledger);
  const changed = await f.service.translateModelInputToChineseIfNeeded({ modelInput: english + "Changed facts.", context: f.context(), config: f.config });
  assert.equal(changed.translated, false); assert.equal(f.calls(), 2);
  const changedModel = await f.service.translateGeneratedCompanyTextIfNeeded({ text: english, fieldName: "核心业务", context: f.context(), config: { ...f.config, model: "new" } });
  assert.equal(changedModel, english.trim()); assert.equal(f.calls(), 2);
});
test("translation checkpoint rejection preserves usable translation and records its uncertainty", async () => {
  const f = fixture({ saveFails: true }); const context = f.context();
  const result = await f.service.translateModelInputToChineseIfNeeded({ modelInput: english, context, config: f.config });
  assert.equal(result.translated, true); assert.equal(result.text, "公司提供企业软件服务。");
  assert.equal(f.calls(), 1);
  assert.match(context.companyModelCheckpointWarnings[0].error, /checkpoint unavailable/);
  assert.equal(f.ledger().calls.length, 1);
});


test("empty persisted translation cannot be accepted or trigger a paid retry", async () => {
  const f = fixture();
  const run = () => f.service.translateModelInputToChineseIfNeeded({ modelInput: english, context: f.context(), config: f.config });
  await run();
  Object.values(f.saved())[0].artifactsByStage.response.result.value = {};
  const result = await run();
  assert.equal(result.translated, false); assert.equal(result.text, english);
  assert.equal(f.calls(), 1);
});
