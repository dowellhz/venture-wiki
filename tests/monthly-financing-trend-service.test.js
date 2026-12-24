"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildMonthlyFinancingTrendDigest,
  buildMonthlyFinancingTrendPrompt,
  inspectMonthlyFinancingTrendReport,
  normalizeMonthlyFinancingTrendReportHeadings
} = require("../financing-trends/monthly-financing-trend-service.js");
const {
  getMonthlyFinancingTrendVariant,
  listScheduledMonthlyFinancingVariants,
  normalizeMonthlyFinancingTrendVariant
} = require("../financing-trends/monthly-financing-trend-variant-registry.js");

const events = [{
  region: "CN",
  companyName: "康宁医疗",
  industry: "医疗器械",
  financingDate: "2026-07-01",
  financingRound: "A轮",
  financingAmount: "2亿元人民币",
  investors: ["健康资本", "联合基金"],
  sourceUrls: ["https://example.cn/health"]
}, {
  region: "OVERSEAS",
  companyName: "Global Bio",
  industry: "Biotech",
  financingDate: "2026-07-02",
  financingRound: "Series B",
  financingAmount: "$100M",
  investors: ["Global Ventures", "联合基金"],
  sourceUrls: ["https://example.com/bio"]
}, {
  region: "US",
  companyName: "Cloud AI",
  industry: "AI infrastructure",
  financingDate: "2026-07-03",
  financingRound: "Seed",
  financingAmount: "$10M",
  investors: ["Global Ventures"],
  sourceUrls: ["https://example.com/cloud"],
  topicClassification: {
    topic: "ai",
    included: true,
    confidence: 0.95,
    layer: "infrastructure",
    method: "authoritative"
  }
}, {
  region: "CN",
  companyName: "星火智能",
  industry: "AI Agent",
  financingDate: "2026-07-03",
  financingRound: "天使轮",
  financingAmount: "5000万元人民币",
  investors: ["未来资本"],
  sourceUrls: ["https://example.cn/agent"],
  topicClassification: {
    topic: "ai",
    included: true,
    confidence: 0.92,
    layer: "agent",
    method: "structured_ai"
  }
}, {
  region: "OVERSEAS",
  companyName: "Clean Water Diagnostics",
  industry: "其他 / 环境检测",
  summary: "Provides PFAS environmental diagnostics for utilities.",
  financingDate: "2026-07-03",
  financingRound: "Seed",
  financingAmount: "$3M",
  topicEvidence: {
    investmentField: "其他 / 环境检测",
    directoryClassification: {
      categories: [{ level1: "其他", level2: "环境检测" }],
      rejected: [{ level1: "医疗健康", level2: "医疗器械" }]
    }
  }
}];

test("overseas monthly digest includes overseas companies and deeper capital statistics", () => {
  const digest = buildMonthlyFinancingTrendDigest(events, {
    variant: "overseas",
    from: "2026-06-04",
    to: "2026-07-04",
    now: new Date("2026-07-04T00:00:00.000Z")
  });

  assert.equal(digest.eventCount, 3);
  assert.equal(digest.region, "OVERSEAS");
  assert.deepEqual(digest.allEvents.map((event) => event.companyName), ["Clean Water Diagnostics", "Cloud AI", "Global Bio"]);
  assert.equal(digest.investorStats[0].investor, "Global Ventures");
  assert.equal(digest.investorStats[0].eventCount, 2);
  assert.equal(digest.amountBandStats.reduce((sum, item) => sum + item.count, 0), 3);
  assert.equal(digest.capitalConcentration.top5Share, 1);
  assert.match(digest.summaryBullets[0], /3 起海外融资事件/);
});

test("China monthly digest includes a persisted twelve-month growth series", () => {
  const digest = buildMonthlyFinancingTrendDigest([{
    id: "cn_growth_1",
    region: "CN",
    financingDate: "2026-07-12",
    financingAmount: "1亿元"
  }, {
    id: "overseas_growth_1",
    region: "OVERSEAS",
    financingDate: "2026-07-13",
    financingAmount: "2亿元"
  }], {
    variant: "cn",
    from: "2026-07-01",
    to: "2026-07-31"
  });

  assert.equal(digest.financingGrowth.period, "monthly");
  assert.equal(digest.financingGrowth.buckets.length, 12);
  assert.equal(digest.financingGrowth.buckets.at(-1).eventCount, 1);
});

test("healthcare monthly digest compares China and overseas medical companies only", () => {
  const digest = buildMonthlyFinancingTrendDigest(events, {
    variant: "healthcare",
    from: "2026-06-04",
    to: "2026-07-04"
  });

  assert.equal(digest.eventCount, 2);
  assert.deepEqual(digest.regionStats.map((item) => [item.region, item.count]), [["CN", 1], ["OVERSEAS", 1]]);
  assert.deepEqual(digest.allEvents.map((event) => event.companyName), ["Global Bio", "康宁医疗"]);
  assert.deepEqual(digest.industryStats.map((item) => item.industry).sort(), ["医疗健康 / 医疗器械", "医疗健康 / 生命科学"]);
  assert.match(digest.summaryBullets[0], /中国 1 起、海外 1 起/);
  assert.doesNotMatch(digest.allEvents.map((event) => event.companyName).join(" "), /Cloud AI/);
  assert.doesNotMatch(digest.allEvents.map((event) => event.companyName).join(" "), /Clean Water Diagnostics/);
});

test("AI monthly digest covers classified China and overseas AI companies only", () => {
  const digest = buildMonthlyFinancingTrendDigest(events, {
    variant: "ai",
    from: "2026-06-04",
    to: "2026-07-04"
  });

  assert.equal(digest.eventCount, 2);
  assert.equal(digest.region, "ALL");
  assert.deepEqual(digest.regionStats.map((item) => [item.region, item.count]), [["CN", 1], ["OVERSEAS", 1]]);
  assert.deepEqual(digest.allEvents.map((event) => event.companyName), ["Cloud AI", "星火智能"]);
  assert.deepEqual(digest.industryStats.map((item) => item.industry).sort(), ["AI / Agent", "AI / 基础设施层"]);
  assert.match(digest.summaryBullets[0], /中国 1 起、海外 1 起/);
  assert.doesNotMatch(digest.allEvents.map((event) => event.companyName).join(" "), /Global Bio/);
});

test("monthly prompts require richer overseas healthcare and AI analysis", () => {
  const overseas = buildMonthlyFinancingTrendDigest(events, { variant: "overseas", from: "2026-06-04", to: "2026-07-04" });
  const healthcare = buildMonthlyFinancingTrendDigest(events, { variant: "healthcare", from: "2026-06-04", to: "2026-07-04" });
  const ai = buildMonthlyFinancingTrendDigest(events, { variant: "ai", from: "2026-06-04", to: "2026-07-04" });
  ai.companyResearchContext = {
    policy: "ingested_company_first",
    eventCount: 2,
    linkedEventCount: 1,
    linkedCompanyCount: 1,
    includedCompanyCount: 1,
    companies: []
  };
  const overseasPrompt = buildMonthlyFinancingTrendPrompt(overseas, { variant: "overseas" });
  const healthcarePrompt = buildMonthlyFinancingTrendPrompt(healthcare, { variant: "healthcare" });
  const aiPrompt = buildMonthlyFinancingTrendPrompt(ai, { variant: "ai" });

  assert.match(overseasPrompt, /# 大额事件与集中度/);
  assert.match(overseasPrompt, /# 地区与机构结构/);
  assert.match(overseasPrompt, /## 行业与轮次交叉/);
  assert.match(healthcarePrompt, /# 行业阶段判断/);
  assert.match(healthcarePrompt, /# 产业链、价值链与利润池/);
  assert.match(healthcarePrompt, /# 国内外结构对比/);
  assert.match(healthcarePrompt, /# 技术路线与关键瓶颈/);
  assert.match(healthcarePrompt, /临床验证、支付和商业化路径/);
  assert.match(healthcarePrompt, /技术平台和单一资产、临床阶段与授权交易/);
  assert.match(healthcarePrompt, /不得把不同验证路径的医疗公司混成笼统的“医疗创新”主题/);
  assert.match(aiPrompt, /# 技术路线与关键瓶颈/);
  assert.match(aiPrompt, /# 竞争格局与战略群组/);
  assert.match(aiPrompt, /# 资本流向与基本面背离/);
  assert.match(aiPrompt, /AI 原生主营公司与仅在内部使用或宣传 AI 的公司/);
  assert.match(aiPrompt, /## 系统投资分析计划/);
  assert.match(aiPrompt, /## 系统入库公司研究上下文（仅供分析，不作为正文标签）/);
  assert.match(aiPrompt, /已入库公司优先/);
  assert.match(aiPrompt, /外部搜索可以补充新公司或行业背景/);
  assert.match(aiPrompt, /「确认」「待观察」或「不支持」/);
  assert.match(aiPrompt, /详细的‘已知偏差’放在靠后的‘风险与待核验信息’下/);
});

test("monthly report quality validates variant headings and public URLs", () => {
  const headings = [
    "摘要",
    "样本口径与偏差",
    "海外融资总体结构",
    "行业与赛道趋势",
    "轮次与创业阶段",
    "金额分层与资本集中",
    "活跃投资机构",
    "早期创业动向",
    "重点公司观察",
    "投资含义与反向证据",
    "风险与待核验信息",
    "参考来源"
  ].map((heading) => `## # ${heading}`).join("\n");
  const normalized = normalizeMonthlyFinancingTrendReportHeadings(`${headings}\nhttps://example.com/source`, { variant: "overseas" });

  assert.match(normalized, /^# 海外融资总体结构$/m);
  assert.equal(inspectMonthlyFinancingTrendReport(normalized, { variant: "overseas" }).ok, true);
  assert.equal(inspectMonthlyFinancingTrendReport(normalized.replace("# 活跃投资机构", "# 投资方"), { variant: "overseas" }).ok, false);
  assert.equal(inspectMonthlyFinancingTrendReport(`${normalized}\n# 未来一个月观察`, { variant: "overseas" }).ok, false);
});

test("AI monthly heading normalization canonicalizes optional CJK and Latin spacing", () => {
  const compactHeadings = getMonthlyFinancingTrendVariant("ai").requiredHeadings
    .map((heading) => `## ${heading.replace(/\s+/gu, "")}`)
    .join("\n");
  const normalized = normalizeMonthlyFinancingTrendReportHeadings(`${compactHeadings}\nhttps://example.com/ai`, { variant: "ai" });

  assert.match(normalized, /^# 行业定义与研究方法$/m);
  assert.match(normalized, /^# 技术路线与关键瓶颈$/m);
  assert.equal(inspectMonthlyFinancingTrendReport(normalized, { variant: "ai" }).ok, true);
});

test("AI monthly heading normalization removes internal company context labels", () => {
  const normalized = normalizeMonthlyFinancingTrendReportHeadings([
    "# 重点公司与商业化观察",
    "## 1. Mistral AI（模型层，法国）——资料包公司"
  ].join("\n"), { variant: "ai" });

  assert.match(normalized, /^## 1\. Mistral AI（模型层，法国）$/m);
  assert.doesNotMatch(normalized, /资料包公司/);
});

test("AI monthly normalization places known biases after investment analysis", () => {
  const normalized = normalizeMonthlyFinancingTrendReportHeadings([
    "# 样本口径与偏差",
    "## 已知偏差",
    "金额披露率有限。",
    "# 投资含义与反向证据",
    "投资分析。",
    "# 风险与待核验信息",
    "交易风险。",
    "# 参考来源",
    "https://example.com/ai"
  ].join("\n"), { variant: "ai" });

  assert.ok(normalized.indexOf("# 风险与待核验信息") < normalized.indexOf("## 已知偏差"));
  assert.ok(normalized.indexOf("# 投资含义与反向证据") < normalized.indexOf("## 已知偏差"));
});

test("monthly report quality observes whether ingested company profiles were used without creating a new publish blocker", () => {
  const headings = getMonthlyFinancingTrendVariant("ai").requiredHeadings
    .map((heading) => `# ${heading}`)
    .join("\n");
  const quality = inspectMonthlyFinancingTrendReport(`${headings}\n星火智能与 Aero Agent 体现出企业应用融资分化。\nhttps://example.com/source`, {
    variant: "ai",
    companyResearchContext: {
      companies: [
        { companyName: "星火智能" },
        { companyName: "Aero Agent" },
        { companyName: "Infra Core" }
      ]
    }
  });

  assert.equal(quality.ok, true);
  assert.equal(quality.companyContextUsage.availableCompanyCount, 3);
  assert.equal(quality.companyContextUsage.mentionedCompanyCount, 2);
  assert.equal(quality.companyContextUsage.meetsMinimum, false);
});

test("AI monthly variant is registered for all-region scheduled workflow", () => {
  assert.equal(normalizeMonthlyFinancingTrendVariant("人工智能"), "ai");
  assert.equal(getMonthlyFinancingTrendVariant("ai").region, "all");
  assert.equal(getMonthlyFinancingTrendVariant("ai").includePublishedUsCompanyRecords, true);
  assert.deepEqual(listScheduledMonthlyFinancingVariants(), ["cn", "overseas", "healthcare", "ai"]);

  const report = `${getMonthlyFinancingTrendVariant("ai").requiredHeadings.map((heading) => `# ${heading}`).join("\n")}\nhttps://example.com/ai`;
  assert.equal(inspectMonthlyFinancingTrendReport(report, { variant: "ai" }).ok, true);
});
