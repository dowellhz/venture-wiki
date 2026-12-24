"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanySourceRelevanceService } = require("../company/ai/company-source-relevance-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
function fixture({ saveFails = false, maxCalls = 1 } = {}) {
  let saved = {}, ledger, calls = 0;
  const company = { title: "Test Company" };
  const pages = [{ url: "https://company.test", rawText: "Test Company provides verified enterprise services. ".repeat(80) }];
  const service = createCompanySourceRelevanceService({
    getModelConfig: () => ({ model: "m", requiresApiKey: false }),
    appendAuditEvent: async () => {}, signalWithTimeout: () => ({ clear() {} }),
    modelRequestUrl: () => "https://model.test", parseJsonObject: JSON.parse, recordUsage: async () => {},
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ usage: { total_tokens: 10 },
      choices: [{ message: { content: JSON.stringify({ reviews: [{ index: 0, decision: "same", decisionConfidence: 0.99,
        evidenceQuote: "Test Company provides verified enterprise services." }] }) } }]
    }) }; }
  });
  const context = () => ({ jobId: "original", modelCallOutputTokenLimit: 128,
    checkpointData: structuredClone(saved), checkpoint: async patch => {
      if (saveFails) throw new Error("checkpoint unavailable");
      saved = { ...saved, ...structuredClone(patch) }; return { ok: true };
    }, modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: `attempt-${calls}`,
      policy: { maxCalls, maxTokens: 20000, maxDurationMs: 60000 }, checkpoint: ledger,
      saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) });
  return { service, company, pages, context, calls: () => calls, saved: () => saved, ledger: () => structuredClone(ledger) };
}
test("source identity restores raw result under original exhausted budget and revalidates evidence", async () => {
  const f = fixture();
  const first = await f.service.classifyCompanySourcePages(f.company, f.pages, f.context());
  const ledger = f.ledger();
  assert.equal(first[0].sameEntity, true);
  assert.deepEqual(await f.service.classifyCompanySourcePages(f.company, f.pages, f.context()), first);
  assert.deepEqual(f.ledger(), ledger); assert.equal(f.calls(), 1);
  Object.values(f.saved())[0].artifactsByStage.response.result.value.reviews[0].evidenceQuote = "Invented evidence that is absent";
  const restored = await f.service.classifyCompanySourcePages(f.company, f.pages, f.context());
  assert.equal(restored[0].sameEntity, null); assert.equal(f.calls(), 1);
});
test("source changes outside prompt truncation invalidate result without granting a new budget", async () => {
  const f = fixture(); await f.service.classifyCompanySourcePages(f.company, f.pages, f.context());
  const changed = [{ ...f.pages[0], rawText: f.pages[0].rawText + "Different entity at the end." }];
  assert.deepEqual(await f.service.classifyCompanySourcePages(f.company, changed, f.context()), []);
  assert.equal(f.calls(), 1);
});
test("source identity keeps independently reusable checkpoints for multiple page batches", async () => {
  const f = fixture({ maxCalls: 2 });
  const secondPages = [{ url: "https://company.test/about", rawText: "Test Company provides verified enterprise services. ".repeat(40) }];
  const first = await f.service.classifyCompanySourcePages(f.company, f.pages, f.context());
  const second = await f.service.classifyCompanySourcePages(f.company, secondPages, f.context());
  assert.equal(f.calls(), 2);
  assert.equal(Object.keys(f.saved()).filter(key => key.startsWith("companyModelResult_")).length, 2);
  assert.deepEqual(await f.service.classifyCompanySourcePages(f.company, f.pages, f.context()), first);
  assert.deepEqual(await f.service.classifyCompanySourcePages(f.company, secondPages, f.context()), second);
  assert.equal(f.calls(), 2);
});
test("source checkpoint failure retains valid identity result and observable warning", async () => {
  const f = fixture({ saveFails: true }), context = f.context();
  const result = await f.service.classifyCompanySourcePages(f.company, f.pages, context);
  assert.equal(result[0].sameEntity, true); assert.equal(f.calls(), 1);
  assert.match(context.companyModelCheckpointWarnings[0].error, /checkpoint unavailable/);
});

test("material source filtering retains checkpoint warnings with the accepted source", async () => {
  const { createCompanyMaterialSourceIdentityService } = require("../company/company-material-source-identity-service.js");
  const f = fixture({ saveFails: true });
  const filter = createCompanyMaterialSourceIdentityService({ modelAnalysisService: f.service });
  const result = await filter.filterMaterialSourcePages({ companyName: f.company.title,
    material: { title: "material", publicPages: f.pages }, context: f.context() });
  assert.equal(result.publicPages.length, 1);
  assert.match(result.modelCheckpointWarnings[0].error, /checkpoint unavailable/);
});
