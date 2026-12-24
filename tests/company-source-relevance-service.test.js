"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCompanySourceRelevanceMessages,
  createCompanySourceRelevanceService,
  normalizeBoolean,
  normalizeCompanySourceRelevanceResult,
  normalizePageInputs
} = require("../company/ai/company-source-relevance-service.js");
const { testEnv } = require("./helpers/env.js");
const { createEntryRegenerationSourceRelevanceService } = require("../entry/entry-regeneration-source-relevance-service.js");

test("company source relevance prompt rejects same-name projects semantically", () => {
  const messages = buildCompanySourceRelevanceMessages({ title: "CuFlow", summary: "AI 学习平台" }, [
    { index: 0, url: "https://github.test/cuflow", title: "CuFlow PCB", text: "EDA repository" }
  ]);
  assert.match(messages[0].content, /同名开源项目/);
  assert.match(messages[0].content, /decisionConfidence 表示你对上述判断本身的置信度/);
  assert.match(messages[1].content, /AI 学习平台/);
});

test("company source relevance result is indexed and confidence bounded", () => {
  const inputs = normalizePageInputs([{ url: "https://a.test", rawText: "A" }, { url: "https://b.test", rawText: "B" }]);
  const result = normalizeCompanySourceRelevanceResult({ reviews: [
    { index: 1, relevant: false, confidence: 2, reason: "同名项目" }
  ] }, inputs);
  assert.equal(result[0].confidence, 0);
  assert.equal(result[1].confidence, 1);
  assert.equal(result[1].relevant, false);
});

test("company source relevance accepts compatible boolean and confidence field names", () => {
  const inputs = normalizePageInputs([{ url: "https://other.test", rawText: "Other company" }]);
  const result = normalizeCompanySourceRelevanceResult({ reviews: [{
    index: 0,
    sameEntity: "false",
    confidenceScore: "0.96",
    reason: "属于另一家公司"
  }] }, inputs);
  assert.equal(result[0].relevant, false);
  assert.equal(result[0].confidence, 0.96);
  assert.equal(normalizeBoolean("yes"), true);
  assert.equal(normalizeBoolean("unknown"), false);
});

test("company source relevance distinguishes explicit mismatch from unknown", () => {
  const inputs = normalizePageInputs([
    { url: "https://other.test", rawText: "Other company" },
    { url: "https://uncertain.test", rawText: "Ambiguous company" }
  ]);
  const result = normalizeCompanySourceRelevanceResult({ reviews: [
    { index: 0, decision: "different", decisionConfidence: 0.96, reason: "另一家公司" },
    { index: 1, decision: "unknown", decisionConfidence: 0.4, reason: "无法区分" }
  ] }, inputs);
  assert.equal(result[0].sameEntity, false);
  assert.equal(result[0].confidence, 0.96);
  assert.equal(result[1].sameEntity, null);
  assert.equal(result[1].relevant, null);
});

test("company source relevance propagates exhausted model timeouts for job-level retry", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  let requestedTimeoutMs = 0;
  try {
    const service = createCompanySourceRelevanceService({
      getModelConfig: () => ({ apiKey: "test", model: "test-model" }),
      appendAuditEvent: async () => {},
      signalWithTimeout: (_signal, timeoutMs) => {
        requestedTimeoutMs = timeoutMs;
        return { signal: undefined, clear() {} };
      },
      isAbortError: () => false,
      modelRequestUrl: () => "https://model.test",
      parseJsonObject: JSON.parse,
      fetchImpl: async () => {
        const error = new Error("source relevance timeout");
        error.code = "MODEL_REQUEST_TIMEOUT";
        throw error;
      },
      readRuntimeEnv: () => ""
    });

    await assert.rejects(
      service.classifyCompanySourcePages(
        { title: "测试公司" },
        [{ url: "https://source.test", rawText: "测试公司提供企业软件。" }]
      ),
      (error) => error.code === "MODEL_REQUEST_TIMEOUT"
    );
    assert.equal(requestedTimeoutMs, 60000);
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
  }
});

test("regeneration source filter excludes mismatches and ambiguous pages from generation", async () => {
  const sources = [{ id: "s1", parsedText: "AI learning platform\nEDA project", publicPages: [
    { url: "https://company.test", title: "CuFlow learning", rawText: "AI learning platform" },
    { url: "https://github.test", title: "CuFlow PCB", rawText: "CuFlow PCB is an unrelated EDA repository project." },
    { url: "https://uncertain.test", title: "CuFlow", rawText: "CuFlow has an update, but the entity identity remains unclear." }
  ] }];
  const audits = [];
  const service = createEntryRegenerationSourceRelevanceService({
    modelAnalysisService: { classifyCompanySourcePages: async () => [
      { index: 0, relevant: true, confidence: 0.99, evidenceQuote: "AI learning platform" },
      { index: 1, relevant: false, confidence: 0.98, reason: "同名 EDA 项目" },
      { index: 2, relevant: false, confidence: 0.55, reason: "不确定" }
    ] },
    appendAuditEvent: async (...args) => audits.push(args)
  });
  await service.filterRegenerationSourcePages({ entry: { id: "e1", title: "CuFlow", type: "公司" }, sources });
  assert.deepEqual(sources[0].publicPages.map((page) => page.url), ["https://company.test"]);
  assert.doesNotMatch(sources[0].parsedText, /EDA project|unknown/);
  assert.equal(sources[0].withheldSourceAttempts.length, 1);
  assert.equal(audits[0][0], "entry.regenerate.source_entity_filter");
});
