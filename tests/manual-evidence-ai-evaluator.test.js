const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildEvidenceEvaluationMessages,
  normalizeEvidenceEvaluation
} = require("../radar-company/manual-evidence-ai-evaluator.js");

test("manual evidence evaluator accepts semantic business phrasing across sources", () => {
  const pages = [
    { url: "https://business.test", text: "桌面级 CNC 企业奇塑科技正在搭建 AI 自主决策的柔性工厂。" },
    { url: "https://funding.test", text: "奇塑科技完成近亿元天使轮融资，由测试资本投资。" }
  ];
  const result = normalizeEvidenceEvaluation({
    companyMatch: true,
    businessDefinition: { supported: true, fact: "桌面级 CNC 企业", evidence: "桌面级 CNC 企业奇塑科技", sourceUrl: pages[0].url },
    financingFacts: {
      round: { supported: true, value: "天使轮", evidence: "完成近亿元天使轮融资", sourceUrl: pages[1].url },
      amount: { supported: true, value: "近亿元", evidence: "完成近亿元天使轮融资", sourceUrl: pages[1].url },
      investors: { supported: true, value: "测试资本", evidence: "由测试资本投资", sourceUrl: pages[1].url }
    },
    usableSourceUrls: pages.map((page) => page.url),
    confidence: 0.96,
    ready: true
  }, pages, { model: "mock", evaluatedAt: "2026-07-15T00:00:00.000Z" });

  assert.equal(result.ready, true);
  assert.equal(result.financingFactCount, 3);
  assert.deepEqual(result.supportingSourceUrls, pages.map((page) => page.url));
});

test("manual evidence evaluator derives readiness instead of trusting model ready flag", () => {
  const pages = [{ url: "https://weak.test", text: "某公司发布新闻。" }];
  const result = normalizeEvidenceEvaluation({ companyMatch: true, ready: true }, pages, {});

  assert.equal(result.ready, false);
  assert.deepEqual(result.missing, ["公司业务定义", "至少两类融资事实"]);
});

test("manual evidence evaluator prompt rejects fixed business-definition phrasing", () => {
  const messages = buildEvidenceEvaluationMessages({ companyName: "奇塑科技" }, [{ url: "https://36kr.test", title: "融资", text: "桌面级 CNC 企业奇塑科技完成融资。" }]);

  assert.match(messages[0].content, /不能要求固定句式/);
  assert.match(messages[0].content, /日期最新的一次已完成融资/);
  assert.match(messages[1].content, /桌面级 CNC 企业奇塑科技/);
});

const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createManualEvidenceAiEvaluator } = require("../radar-company/manual-evidence-ai-evaluator.js");
function budgetFixture() {
  let ledger, calls = 0, save = true, lookup = true, audit = true;
  const artifacts = new Map();
  const config = { baseUrl: "https://model.test/v1", model: "fixture", apiKey: "key" };
  const store = { find: async key => !lookup ? { ok: false, error: "lease lost" }
    : artifacts.has(key) ? { ok: true, found: true, ...structuredClone(artifacts.get(key)) } : { ok: true, found: false },
    write: async (value, { requestKey }) => {
      if (!save) return { ok: false, error: "save unavailable" };
      const serialized = stableSerialize(value);
      const reference = { kind: "task-artifact-v1", taskId: "original", bytes: Buffer.byteLength(serialized),
        digest: createHash("sha256").update(serialized).digest("hex") };
      artifacts.set(requestKey, { value: structuredClone(value), reference }); return { ok: true, reference };
    } };
  const context = () => ({ radarBusinessTaskId: "original", modelArtifactStore: store,
    modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: "replacement", checkpoint: ledger,
      now: () => 100, policy: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 10000 },
      saveCheckpoint: async next => { ledger = structuredClone(next); return { ok: true }; } }) });
  const create = () => createManualEvidenceAiEvaluator({ getModelConfig: () => config, recordUsage: async () => {},
    appendAuditEvent: async type => { if (!audit && type === "financing.radar.manual_evidence_evaluation") throw new Error("audit unavailable"); },
    now: () => "fixture-date", fetchImpl: async (_url, options) => {
      calls++; assert.equal(JSON.parse(options.body).max_tokens, 2400);
      return { ok: true, json: async () => ({ usage: { total_tokens: 20 }, choices: [{ message: { content: JSON.stringify({
        companyMatch: true, businessDefinition: { supported: true, fact: "机器人", evidence: "制造机器人", sourceUrl: "https://news.test" },
        financingFacts: { round: { supported: true, evidence: "A轮", sourceUrl: "https://news.test" },
          amount: { supported: true, evidence: "亿元", sourceUrl: "https://news.test" } }
      }) } }] }) };
    } });
  return { create, context, config, calls: () => calls, ledger: () => structuredClone(ledger),
    rejectSave: () => { save = false; }, rejectLookup: () => { lookup = false; }, rejectAudit: () => { audit = false; } };
}
const budgetPages = [{ url: "https://news.test", text: "星河制造机器人，完成亿元A轮融资" }];

test("manual evidence evaluation reuses the original paid result before candidate commit", async () => {
  const f = budgetFixture(); const candidate = { companyName: "星河" };
  const first = await f.create().evaluate(candidate, budgetPages, {}, f.context());
  assert.equal(first.ready, true); const ledger = f.ledger(); f.config.apiKey = "";
  assert.deepEqual(await f.create().evaluate(candidate, budgetPages, {}, f.context()), first);
  assert.equal(f.calls(), 1); assert.deepEqual(f.ledger(), ledger);
  f.config.apiKey = "key";
  const changed = await f.create().evaluate(candidate, [{ ...budgetPages[0], text: "改变来源正文" }], {}, f.context());
  assert.equal(changed.status, "failed"); assert.equal(f.calls(), 1);
});

test("manual evidence evaluation retains a successful assessment when saving or auditing fails", async () => {
  for (const failure of ["save", "audit"]) {
    const f = budgetFixture(); if (failure === "save") f.rejectSave(); else f.rejectAudit();
    const context = f.context();
    const result = await f.create().evaluate({}, budgetPages, {}, context);
    assert.equal(result.ready, true); assert.equal(f.calls(), 1);
    assert(result.modelCallWarnings.some(warning => warning.code === (failure === "save"
      ? "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED" : "MANUAL_EVIDENCE_AUDIT_UNCONFIRMED")));
    assert(context.modelCallWarnings.length > 0);
  }
});

test("manual evidence evaluation refuses uncertain restore and propagates pre-cancellation", async () => {
  const f = budgetFixture(); f.rejectLookup();
  const result = await f.create().evaluate({}, budgetPages, {}, f.context());
  assert.equal(result.status, "failed"); assert.match(result.error, /lease lost/); assert.equal(f.calls(), 0);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(f.create().evaluate({}, budgetPages, {}, { ...f.context(), signal: controller.signal }), { name: "AbortError" });
  assert.equal(f.calls(), 0);
});
