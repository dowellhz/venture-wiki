const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeTokenUsage,
  recordTokenUsage,
  buildTokenUsageSummary,
  normalizeUsageType,
  resolveUsageType,
  TOKEN_USAGE_TYPES
} = require("../shared/token-usage-service.js");

test("normalizeTokenUsage reads openai and anthropic compatible fields", () => {
  assert.deepEqual(normalizeTokenUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }), {
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15
  });
  assert.deepEqual(normalizeTokenUsage({ input_tokens: 8, output_tokens: 4 }), {
    inputTokens: 8,
    outputTokens: 4,
    totalTokens: 12
  });
});

test("buildTokenUsageSummary groups token usage by day and type", async () => {
  const now = Date.now;
  Date.now = () => Date.parse("2026-06-24T00:00:00.000Z");
  const events = [];
  try {
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-23T01:00:00.000Z" }), {
      model: "deepseek-chat",
      type: "问答",
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
    });
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-23T02:00:00.000Z" }), {
      model: "deepseek-v4-flash",
      type: "联网检索",
      usage: { input_tokens: 20, output_tokens: 10 },
      meta: { companyResearchGroupLabel: "产品业务" }
    });
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-23T03:00:00.000Z" }), {
      model: "deepseek-v4-flash",
      type: "入库生成",
      usage: { input_tokens: 30, output_tokens: 15 },
      meta: { group: "融资信息" }
    });
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-23T04:00:00.000Z" }), {
      model: "deepseek-chat",
      type: "文档整理",
      usage: { input_tokens: 8, output_tokens: 2 }
    });

    const summary = await buildTokenUsageSummary(async () => events, { days: 7 });

    assert.equal(summary.total.totalTokens, 235);
    assert.equal(summary.grandTotal.totalTokens, 235);
    assert.equal(summary.byDay[0].day, "2026-06-23");
    assert.equal(summary.byDay[0].calls, 4);
    assert.deepEqual(summary.byType.map((item) => item.type), TOKEN_USAGE_TYPES);
    assert.deepEqual(summary.byTypeGrandTotal.map((item) => item.type), TOKEN_USAGE_TYPES);
    assert.equal(summary.byType.find((item) => item.type === "问答").totalTokens, 150);
    assert.equal(summary.byTypeGrandTotal.find((item) => item.type === "问答").totalTokens, 150);
    assert.equal(summary.byType.find((item) => item.type === "其他").totalTokens, 0);
    assert.equal(summary.byType.find((item) => item.type === "联网检索").totalTokens, 30);
    assert.equal(summary.byType.find((item) => item.type === "企业研究").totalTokens, 45);
    assert.equal(summary.byType.find((item) => item.type === "内容与演示").totalTokens, 10);
    assert.equal("byCompanyResearchGroup" in summary, false);
  } finally {
    Date.now = now;
  }
});

test("buildTokenUsageSummary keeps grand total outside the selected window", async () => {
  const now = Date.now;
  Date.now = () => Date.parse("2026-06-30T00:00:00.000Z");
  try {
    const events = [];
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-29T01:00:00.000Z" }), {
      type: "联网检索",
      usage: { total_tokens: 10 }
    });
    await recordTokenUsage(async (type, detail) => events.push({ type, detail, at: "2026-06-01T01:00:00.000Z" }), {
      type: "入库生成",
      usage: { total_tokens: 90 }
    });

    const summary = await buildTokenUsageSummary(async () => events, { days: 7 });

    assert.equal(summary.total.totalTokens, 10);
    assert.equal(summary.grandTotal.totalTokens, 100);
    assert.equal(summary.byType.find((item) => item.type === "联网检索").totalTokens, 10);
    assert.equal(summary.byType.find((item) => item.type === "企业研究").totalTokens, 0);
    assert.equal(summary.byTypeGrandTotal.find((item) => item.type === "联网检索").totalTokens, 10);
    assert.equal(summary.byTypeGrandTotal.find((item) => item.type === "企业研究").totalTokens, 90);
  } finally {
    Date.now = now;
  }
});

test("buildTokenUsageSummary uses compact stored aggregates for historical totals", async () => {
  const recentEvents = [{
    type: "model.token_usage",
    at: new Date().toISOString(),
    detail: { type: "问答", inputTokens: 10, outputTokens: 5, totalTokens: 15 }
  }];
  const summary = await buildTokenUsageSummary(async () => recentEvents, {
    days: 7,
    readGrandTotals: async () => [{
      type: "问答",
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      calls: 12
    }]
  });

  assert.equal(summary.total.totalTokens, 15);
  assert.deepEqual(summary.grandTotal, { inputTokens: 100, outputTokens: 50, totalTokens: 150, calls: 12 });
  assert.equal(summary.byTypeGrandTotal.find((item) => item.type === "问答").calls, 12);
});

test("buildTokenUsageSummary uses compact period aggregates for daily totals", async () => {
  const summary = await buildTokenUsageSummary(async () => assert.fail("detail rows should not be needed"), {
    days: 7,
    readPeriodTotals: async () => [{
      at: new Date().toISOString(),
      type: "联网检索",
      inputTokens: 40,
      outputTokens: 20,
      totalTokens: 60,
      calls: 5
    }],
    readGrandTotals: async () => []
  });

  assert.deepEqual(summary.total, { inputTokens: 40, outputTokens: 20, totalTokens: 60, calls: 5 });
  assert.equal(summary.byDay[0].calls, 5);
  assert.equal(summary.byType.find((item) => item.type === "联网检索").totalTokens, 60);
});

test("buildTokenUsageSummary exposes incomplete durable-ledger coverage", async () => {
  const summary = await buildTokenUsageSummary(async () => [], {
    days: 7,
    readPeriodTotals: async () => [],
    readGrandTotals: async () => [],
    readPeriodCoverage: async () => ({
      complete: false,
      startsAt: "2026-08-04T04:00:00.000Z",
      requestedFrom: "2026-08-01T00:00:00.000Z"
    })
  });

  assert.deepEqual(summary.coverage, {
    complete: false,
    startsAt: "2026-08-04T04:00:00.000Z",
    requestedFrom: "2026-08-01T00:00:00.000Z"
  });
});

test("normalizeUsageType maps common model operations into dashboard categories", () => {
  assert.equal(normalizeUsageType("qa"), "问答");
  assert.equal(normalizeUsageType("agentic_search"), "问答");
  assert.equal(normalizeUsageType("markdown_polish"), "内容与演示");
  assert.equal(normalizeUsageType("research_plan"), "联网检索");
  assert.equal(normalizeUsageType("公司研究"), "企业研究");
  assert.equal(normalizeUsageType("company_research_group"), "企业研究");
  assert.equal(normalizeUsageType("person_fact_clean"), "人物研究");
  assert.equal(normalizeUsageType("wiki_lint_ai_patch"), "质量审计");
  assert.equal(normalizeUsageType("us_company_radar_normalize"), "海外雷达");
  assert.equal(normalizeUsageType("model_connection_test_main"), "模型运维");
  assert.equal(normalizeUsageType("markdown_summary"), "内容与演示");
});

test("resolveUsageType reclassifies legacy other events by operation", () => {
  assert.equal(resolveUsageType({ type: "其他", operation: "qa" }), "问答");
  assert.equal(resolveUsageType({ type: "其他", operation: "markdown_polish" }), "内容与演示");
  assert.equal(resolveUsageType({ type: "其他", operation: "model_connection_test_main" }), "模型运维");
  assert.equal(resolveUsageType({ type: "其他", operation: "unknown_operation" }), "其他");
});

test("buildTokenUsageSummary requests the full audit log by default", async () => {
  let requestedLimit = null;
  await buildTokenUsageSummary(async (limit) => {
    requestedLimit = limit;
    return [];
  }, { days: 7 });

  assert.equal(requestedLimit, 0);
});

test("usage today matches the daily bucket and preserves aggregated calls", async () => {
  const now = Date.now();
  const summary = await buildTokenUsageSummary(null, { readPeriodTotals: async () => [
    { at: new Date(now).toISOString(), inputTokens: 7, totalTokens: 7, calls: 4 },
    { at: new Date(now).toISOString(), outputTokens: 3, totalTokens: 3, calls: 2 },
    { at: new Date(now - 2 * 86400000).toISOString(), totalTokens: 9, calls: 1 }
  ] });
  assert.deepEqual(summary.todayTotal, { inputTokens: 7, outputTokens: 3, totalTokens: 10, calls: 6 });
  assert.deepEqual(summary.byDay.find(row => row.day === summary.today), { day: summary.today, ...summary.todayTotal });
  assert.equal(summary.total.calls, 7);
  const empty = await buildTokenUsageSummary(async () => []);
  assert.equal(empty.todayTotal.calls, 0);
});
