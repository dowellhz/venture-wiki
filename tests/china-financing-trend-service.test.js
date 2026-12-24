const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildChinaFinancingTrendDigest,
  buildChinaFinancingTrendPrompt,
  inspectChinaFinancingTrendReport,
  normalizeChinaFinancingTrendReportHeadings,
  normalizeRoundGroup,
  formatCnyAmount
} = require("../financing-trends/china-financing-trend-service.js");

const events = [{
  region: "CN",
  companyName: "可灵AI",
  displayName: "可灵AI",
  industry: "AI 与智能化",
  financingDate: "2026-07-01",
  financingRound: "首轮融资",
  financingAmount: "30亿美元（约200亿元人民币）",
  investors: ["腾讯"],
  sourceUrls: ["https://example.cn/kling"]
}, {
  region: "CN",
  companyName: "星辰技术",
  displayName: "星辰技术",
  industry: "半导体与硬件：先进封装",
  financingDate: "2026-06-30",
  financingRound: "A轮",
  financingAmount: "40亿人民币",
  investors: ["元禾原点"],
  sourceUrls: ["https://example.cn/chip"]
}, {
  region: "CN",
  companyName: "硅羽科技",
  displayName: "硅羽科技",
  industry: "通用空中智能",
  financingDate: "2026-06-28",
  financingRound: "融资",
  financingAmount: "数亿元",
  investors: ["锦秋基金"],
  sourceUrls: ["https://example.cn/air"]
}, {
  region: "CN",
  companyName: "早期机器人",
  displayName: "早期机器人",
  industry: "具身智能 / 机器人",
  financingDate: "2026-05-20",
  financingRound: "天使轮",
  financingAmount: "数千万元",
  investors: ["测试资本"],
  sourceUrls: ["https://example.cn/robot"]
}, {
  region: "US",
  companyName: "US AI",
  financingDate: "2026-07-01",
  financingAmount: "$100M",
  sourceUrls: ["https://example.com/us"]
}];

test("buildChinaFinancingTrendDigest aggregates CN financing trend samples", () => {
  const digest = buildChinaFinancingTrendDigest(events, { from: "2025-07-03", to: "2026-07-03", now: new Date("2026-07-03T00:00:00.000Z") });

  assert.equal(digest.eventCount, 4);
  assert.equal(digest.disclosedAmountCount, 4);
  assert.equal(digest.totalDisclosedAmountCny, 25_820_000_000);
  assert.deepEqual(digest.topAmountEvents.map((event) => event.companyName), ["可灵AI", "星辰技术", "硅羽科技", "早期机器人"]);
  assert.deepEqual(digest.earlyStageEvents.map((event) => event.companyName), ["星辰技术", "早期机器人"]);
  assert.equal(digest.monthlyStats.find((item) => item.month === "2026-06").count, 2);
  assert.equal(digest.industryStats[0].count, 1);
  assert.match(digest.summaryBullets[0], /4 起中国融资事件/);
});

test("buildChinaFinancingTrendPrompt includes required trend sections and sample caveat", () => {
  const digest = buildChinaFinancingTrendDigest(events, { from: "2025-07-03", to: "2026-07-03" });
  digest.investmentThemes = {
    frameworkId: "vc-financing-analysis-v1",
    reportKind: "monthly",
    hasHistoricalBaseline: false,
    sampleAssessment: { allowedConclusionStrength: "medium" },
    themes: [{
      name: "资本向可验证商业化集中",
      sharedPattern: "多起融资强调客户采用",
      oneSentenceThesis: "客户证据正在成为融资分化条件",
      companyNames: ["可灵AI", "星辰技术"],
      causalChain: ["客户预算收紧", "采购更关注回报"],
      commercialMechanism: "订阅收入与标准化交付",
      winnerArchetype: "拥有持续付费客户的厂商",
      investorImplication: "融资共性需要由收入质量证据支持",
      counterEvidence: ["当前样本尚未披露留存率"]
    }]
  };
  const prompt = buildChinaFinancingTrendPrompt(digest);

  assert.match(prompt, /# 研究边界与方法/);
  assert.match(prompt, /# 行业与阶段资本流向/);
  assert.match(prompt, /# 早期资本结构/);
  assert.match(prompt, /Top 5\/Top 10 资本集中度/);
  assert.match(prompt, /## 活跃投资机构 Top 30/);
  assert.match(prompt, /## 行业与轮次交叉/);
  assert.match(prompt, /不等同于全市场完整统计/);
  assert.match(prompt, /## 系统投资分析计划/);
  assert.match(prompt, /资本向可验证商业化集中/);
  assert.match(prompt, /可灵AI/);
  assert.match(prompt, /标准化金额：约216亿元/);
});

test("buildChinaFinancingTrendPrompt removes internal source references and keeps external URLs", () => {
  const digest = buildChinaFinancingTrendDigest([{
    ...events[0],
    sourceUrls: [
      "weekly_event_radar_entry_entry_mr3g6j8m_uhbmx",
      "https://example.cn/public"
    ]
  }], { from: "2025-07-03", to: "2026-07-03" });
  const prompt = buildChinaFinancingTrendPrompt(digest);

  assert.match(prompt, /来源：https:\/\/example\.cn\/public/);
  assert.match(prompt, /可灵AI \| 2026-07-01 \| AI \/ 软件 \| 首轮融资 \| 30亿美元（约200亿元人民币） \| 标准化=约216亿元 \| https:\/\/example\.cn\/public/);
  assert.doesNotMatch(prompt, /weekly_event_radar_entry/);
});

test("inspectChinaFinancingTrendReport requires headings and URLs", () => {
  const headings = [
    "# 摘要",
    "# 样本口径与偏差",
    "# 阶段融资概览",
    "# 行业趋势",
    "# 轮次与创业阶段",
    "# 大额融资与资本集中",
    "# 早期创业动向",
    "# 投资含义与反向证据",
    "# 风险与待核验信息",
    "# 参考来源"
  ].join("\n");

  assert.equal(inspectChinaFinancingTrendReport(headings).ok, false);
  assert.equal(inspectChinaFinancingTrendReport(`${headings}\n- https://example.cn/source`).ok, true);
});

test("normalizeChinaFinancingTrendReportHeadings repairs nested markdown headings", () => {
  const report = [
    "## # 摘要",
    "正文",
    "### # 样本口径与偏差",
    "正文",
    "## # 阶段融资概览",
    "正文",
    "## # 行业趋势",
    "正文",
    "## # 轮次与创业阶段",
    "正文",
    "## # 大额融资与资本集中",
    "正文",
    "## # 早期创业动向",
    "正文",
    "## # 投资含义与反向证据",
    "正文",
    "## # 风险与待核验信息",
    "正文",
    "## # 参考来源",
    "- https://example.cn/source"
  ].join("\n");

  const normalized = normalizeChinaFinancingTrendReportHeadings(report);
  assert.match(normalized, /^# 摘要$/m);
  assert.equal(inspectChinaFinancingTrendReport(normalized).ok, true);
});

test("normalizeChinaFinancingTrendReportHeadings keeps legacy annual reports compatible", () => {
  const report = [
    "# 摘要",
    "# 样本口径与偏差",
    "# 年度融资概览",
    "# 行业趋势",
    "# 轮次与创业阶段",
    "# 大额融资与资本集中",
    "# 早期创业动向",
    "# 投资含义与反向证据",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.cn/source"
  ].join("\n");

  const normalized = normalizeChinaFinancingTrendReportHeadings(report);
  assert.match(normalized, /^# 阶段融资概览$/m);
  assert.equal(inspectChinaFinancingTrendReport(normalized).ok, true);
  assert.equal(inspectChinaFinancingTrendReport(`${normalized}\n# 未来六个月观察`).ok, false);
});

test("normalizeRoundGroup and formatCnyAmount normalize display values", () => {
  assert.equal(normalizeRoundGroup("种子轮"), "Seed/种子轮");
  assert.equal(normalizeRoundGroup("Pre-A+轮"), "Pre-A轮");
  assert.equal(normalizeRoundGroup("B轮"), "B轮");
  assert.equal(normalizeRoundGroup("战略融资"), "战略融资");
  assert.equal(formatCnyAmount(21_600_000_000), "约216亿元");
  assert.equal(formatCnyAmount(20_000_000), "约2000万元");
});
