"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingCandidateDiscoveryService } = require("../radar-company/financing-candidate-discovery-service.js");

test("legacy semantic extraction forwards budget context and blocks transport without confirmed reservation", async () => {
  for (const denied of [true, false]) {
    let fetched = 0;
    const calls = [];
    const service = createFinancingCandidateDiscoveryService({
      sourceDir: "/unused-mock-source-dir", appendAuditEvent: async () => {},
      fetch: async (url, request) => {
        fetched++;
        assert.equal(url, "https://model.example/messages");
        assert.equal(request.headers["x-api-key"], "test-key");
        assert.equal(request.headers.Authorization, undefined);
        assert.equal(JSON.parse(request.body).max_tokens, 600);
        return { ok: true, json: async () => ({ content: [{ type: "text", text: JSON.stringify({
          financingSubjectConfirmed: true, companyName: "星河智能", companyNameEvidenceQuote: "星河智能完成融资", confidence: 0.99
        }) }], usage: { total_tokens: 80 } }) };
      }
    });
    const candidate = { companyName: "星河智能", sourceTitle: "星河智能完成融资", sourceText: "星河智能完成融资" };
    const result = await service.normalizePendingCandidateSemantics(candidate, {
      extractionBaseUrl: "https://model.example/messages", extractionModel: "test", extractionApiKey: "test-key"
    }, { modelCallOutputTokenLimit: 600, modelCallBudget: {
      reserve: async input => { calls.push(input); return denied ? { ok: false, code: "MODEL_BUDGET_EXHAUSTED" } : { ok: true, reservationId: "r" }; },
      settle: async input => { assert.equal(input.status, "succeeded"); assert.equal(input.actualTokens, 80); return { ok: true }; }
    } });
    assert.equal(fetched, denied ? 0 : 1);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].maxTokens > 600);
    assert.equal(calls[0].operation, "financing_candidate_semantic_normalization");
    assert.deepEqual(calls[0].operationBudget, { maxCalls: 3, priorCalls: 0 });
    assert.equal(result.semanticNormalization.status, denied ? "pending" : "confirmed");
  }
});

test("discovery preserves query recovery capability through compaction into retry policy", async () => {
  const { decideScanRetry } = require("../radar-company/financing-radar-scan-retry-policy.js");
  let supported = true;
  const service = createFinancingCandidateDiscoveryService({ sourceDir: "/unused", appendAuditEvent: async () => {},
    getCrawlerRuntime: async () => ({ crawlerService: { fetchConfiguredSearchInfo: async () => ({
      pages: [], queryResumeSupported: supported,
      providerFailures: [{ channel: "crawler", code: "SEARCH_PROVIDER_FAILED", statusCode: 503 }]
    }) } })
  });
  const at = "2026-09-28T00:00:00.000Z";
  const job = { checkpoint: { scanExecution: { version: 1, attempts: 1, startedAt: at } } };
  for (const value of [true, false]) {
    supported = value;
    const result = await service.discoverFinancingScan({ configuredSearchEnabled: true });
    assert.equal(result.ok, false);
    assert.equal(result.failures[0].resumable, value);
    assert.equal(decideScanRetry(job, at, { code: result.code, error: result.error, result }).allowed, value);
  }
});

test("search discovery extraction uses its supplied budget before any model HTTP call", async () => {
  let reservations = 0;
  const context = { modelCallBudget: {
    reserve: async () => { reservations++; return { ok: false, code: "MODEL_BUDGET_EXHAUSTED", error: "budget exhausted" }; },
    settle: async () => assert.fail("denied request has no settlement")
  } };
  const service = createFinancingCandidateDiscoveryService({
    sourceDir: "/unused-mock-source-dir", appendAuditEvent: async () => {},
    fetch: async () => assert.fail("model HTTP must not run"),
    getCrawlerRuntime: async () => ({ crawlerService: { fetchConfiguredSearchInfo: async (_subject, _queries, received) => {
      assert.equal(received, context);
      return { pages: [{ url: "https://source.example/financing", title: "星河智能完成融资", rawText: "星河智能完成融资，提供企业软件服务。".repeat(80) }] };
    } } })
  });
  const result = await service.discoverFinancingCandidates({ configuredSearchEnabled: true,
    extractionApiKey: "test-key", extractionBaseUrl: "https://model.example/messages", extractionModel: "test" }, context);
  assert.equal(reservations, 1);
  assert.deepEqual(result, []);
});

test("semantic quota survives an unsaved result, restart and changed source materials", async () => {
  const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
  let checkpoint;
  let calls = 0;
  const options = { taskId: "candidate-stable", attemptId: "first", now: () => 100,
    policy: { maxCalls: 10, maxTokens: 100000, maxDurationMs: 10000 },
    saveCheckpoint: async value => { checkpoint = value; return { ok: true }; } };
  const service = createFinancingCandidateDiscoveryService({
    sourceDir: "/unused-mock-source-dir", appendAuditEvent: async () => {},
    fetch: async () => {
      calls++;
      return { ok: true, json: async () => ({ content: [{ type: "text", text: JSON.stringify({
        financingSubjectConfirmed: true, companyName: "星河智能", companyNameEvidenceQuote: "星河智能完成融资", confidence: 0.99
      }) }] }) };
    }
  });
  const candidate = { companyName: "星河智能", sourceText: "星河智能完成融资" };
  const config = { extractionApiKey: "test", extractionBaseUrl: "https://model.example/messages",
    extractionModel: "test", aiSemanticNormalizationMaxAttempts: 1 };
  await service.normalizePendingCandidateSemantics(candidate, config, {
    modelCallBudget: createModelCallBudgetService(options)
  });
  assert.equal(calls, 1);
  // Simulate losing the domain result after the durable call reservation succeeded.
  const restarted = createModelCallBudgetService({ ...options, attemptId: "replacement", checkpoint });
  const result = await service.normalizePendingCandidateSemantics({ ...candidate, sourceText: "星河智能完成融资，新增来源" }, config, {
    modelCallBudget: restarted
  });
  assert.equal(result.semanticNormalization.status, "pending");
  assert.equal(calls, 1);
  assert.equal(checkpoint.calls.length, 1);
});

test("structured scan distinguishes budget failures from a normal empty search", async () => {
  for (const failed of [true, false]) {
    const service = createFinancingCandidateDiscoveryService({
      sourceDir: "/unused-mock-source-dir", appendAuditEvent: async () => {},
      getCrawlerRuntime: async () => ({ crawlerService: { fetchConfiguredSearchInfo: async () => ({ pages: [],
        providerFailures: failed ? [{ code: "MODEL_BUDGET_EXHAUSTED", message: "budget exhausted" }] : []
      }) } })
    });
    const result = await service.discoverFinancingScan({ configuredSearchEnabled: true });
    assert.equal(result.ok, !failed);
    assert.equal(result.outcome, failed ? "failed" : "empty");
    if (failed) assert.equal(result.failures[0].code, "MODEL_BUDGET_EXHAUSTED");
  }
});

test("search failure retains successful RSS candidates as a partial scan", async () => {
  const service = createFinancingCandidateDiscoveryService({
    sourceDir: "/unused-mock-source-dir", appendAuditEvent: async () => {},
    getCrawlerRuntime: async () => { throw Object.assign(new Error("search unavailable"), { code: "SEARCH_UNAVAILABLE" }); },
    fetch: async () => ({ ok: true, text: async () => `<rss><channel><item><title><![CDATA[星河智能完成数千万元A轮融资]]></title>
      <link>https://source.example/one</link><description><![CDATA[星河智能是一家机器人公司，本轮融资由示例创投领投，将用于产品研发。]]></description>
      <pubDate>${new Date().toISOString().slice(0, 10)}</pubDate></item></channel></rss>` })
  });
  const result = await service.discoverFinancingScan({ configuredSearchEnabled: true, itjuziRssEnabled: true, lookbackDays: 7 });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, "partial");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.failures[0].code, "SEARCH_UNAVAILABLE");
  assert.equal(result.sources.rss.failed, false);
});

test("recovered provider warnings survive source compaction without failing discovery", async () => {
  const warning = { code: "SEARCH_PROVIDER_FAILED", message: "primary failed", recoveredBy: ["Fallback"] };
  const service = createFinancingCandidateDiscoveryService({
    getCrawlerRuntime: async () => ({ crawlerService: { fetchConfiguredSearchInfo: async () => ({
      pages: [], providerWarnings: [warning], providerFailures: []
    }) } })
  });
  const result = await service.discoverFinancingScan({ configuredSearchEnabled: true });
  assert.equal(result.ok, true);
  assert.equal(result.sources.search.failed, false);
  assert.deepEqual(result.warnings, [{ stage: "search", ...warning }]);
  assert.deepEqual(result.failures, []);
});

test("RSS audit failure retains discovered candidates and records a non-blocking warning", async () => {
  const service = createFinancingCandidateDiscoveryService({ sourceDir: "/unused",
    appendAuditEvent: async () => { throw new Error("audit unavailable"); },
    fetch: async () => ({ ok: true, text: async () => `<rss><channel><item><title><![CDATA[星河智能完成数千万元A轮融资]]></title>
      <link>https://source.example/one</link><description><![CDATA[星河智能是一家机器人公司，本轮融资由示例创投领投。]]></description>
      <pubDate>${new Date().toISOString().slice(0, 10)}</pubDate></item></channel></rss>` })
  });
  const result = await service.discoverFinancingScan({ itjuziRssEnabled: true, lookbackDays: 7 });
  assert.equal(result.ok, true);
  assert.equal(result.candidates.length, 1);
  assert(result.warnings.some(warning => warning.code === "FINANCING_RSS_AUDIT_UNCONFIRMED"));
});
