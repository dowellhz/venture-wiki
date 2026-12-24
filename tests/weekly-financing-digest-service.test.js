const test = require("node:test");
const assert = require("node:assert/strict");

const { buildWeeklyDigest, selectTopAmountEvents } = require("../weekly-financing/weekly-financing-digest-service.js");
const { renderWeeklyDigestMarkdown, renderWeeklyDigestHtml } = require("../weekly-financing/weekly-financing-email-renderer.js");
const { financingEvent } = require("./helpers/weekly-financing-fixtures.js");

const events = [financingEvent({
  region: "CN",
  companyName: "可立点科技",
  displayName: "可立点科技",
  industry: "机器人",
  financingDate: "2026-07-02",
  financingRound: "战略融资",
  financingAmount: "未披露",
  investors: ["力合科创"],
  summary: "面向银发经济的具身智能机器人公司。",
  sourceUrls: ["https://example.cn/news"],
  evidenceLevel: "strong",
  status: "published"
}), financingEvent({
  region: "OVERSEAS",
  companyName: "Example AI",
  displayName: "Example AI",
  industry: "AI infrastructure",
  financingDate: "2026-07-01",
  financingRound: "Series A",
  financingAmount: "$20M",
  investors: ["Alpha Ventures"],
  summary: "Builds deployment tooling for AI agents.",
  sourceUrls: ["https://example.com/funding"],
  evidenceLevel: "strong",
  status: "published"
}), financingEvent({
  region: "OVERSEAS",
  companyName: "AgentOps",
  displayName: "AgentOps",
  industry: "AI agents",
  financingDate: "2026-07-01",
  financingRound: "Seed",
  financingAmount: "$5M",
  investors: ["Alpha Ventures", "Seed Fund"],
  summary: "Builds workflow automation agents for operations teams.",
  sourceUrls: ["https://example.com/agentops"],
  evidenceLevel: "strong",
  status: "published"
})];

test("buildWeeklyDigest creates summary and regional sections", () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(digest.cnEvents.length, 1);
  assert.equal(digest.variant, "compare");
  assert.match(digest.id, /^weekly_compare_financing_/);
  assert.match(digest.title, /^国内与海外投融资对照｜2026-07-02｜/);
  assert.equal(digest.overseasEvents.length, 2);
  assert.equal(digest.overseasTopAmountEvents.length, 2);
  assert.equal(digest.cnTopAmountEvents.length, 1);
  assert.equal(digest.overseasEarlyStageEvents.length, 2);
  assert.equal(digest.cnEarlyStageEvents.length, 0);
  assert.equal(digest.keyCompanies.length, 3);
  assert.equal(digest.reportPeriod.kind, "weekly");
  assert.ok(digest.thematicSections.length >= 1);
  assert.ok(digest.investorActivity.some((investor) => investor.name === "Alpha Ventures" && investor.count === 2));
  assert.ok(digest.earlyStageThemes.length >= 1);
  assert.equal(digest.trendSnapshot.totalEvents, 3);
  assert.ok(digest.signalAlerts.some((alert) => alert.type === "active_investor"));
  assert.equal("watchlist" in digest, false);
  assert.match(digest.subject, /2026-06-26 至 2026-07-02/);
  assert.match(digest.summaryBullets[0], /国内 1 起，海外 2 起/);
});

test("buildWeeklyDigest creates US-only digest copy", () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "OVERSEAS"), {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "us"
  });

  assert.equal(digest.region, "overseas");
  assert.equal(digest.variant, "overseas");
  assert.match(digest.id, /^weekly_overseas_financing_/);
  assert.match(digest.title, /^海外投融资观察｜2026-07-02｜/);
  assert.match(digest.preheader, /海外重点融资公司/);
  assert.match(digest.summaryBullets[0], /海外融资事件/);
  assert.doesNotMatch(digest.summaryBullets.join("\n"), /中国|国内|国内与海外/);
});

test("buildWeeklyDigest creates CN-only digest copy", () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "CN"), {
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "cn"
  });

  assert.equal(digest.region, "cn");
  assert.equal(digest.variant, "cn");
  assert.match(digest.id, /^weekly_cn_financing_/);
  assert.match(digest.title, /^中国投融资观察｜2026-07-02｜/);
  assert.match(digest.preheader, /中国重点融资公司/);
  assert.match(digest.summaryBullets[0], /中国融资事件/);
  assert.doesNotMatch(digest.summaryBullets.join("\n"), /海外|国内与海外/);
});

test("buildWeeklyDigest uses CN-only copy when compare input has no US events", () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "CN"), {
    from: "2026-06-26",
    to: "2026-07-02"
  });
  const markdown = renderWeeklyDigestMarkdown(digest);

  assert.equal(digest.region, "cn");
  assert.equal(digest.variant, "cn");
  assert.match(digest.title, /^中国投融资观察｜2026-07-02｜/);
  assert.match(digest.summaryBullets[0], /本周共跟踪到 1 起值得关注的中国融资事件/);
  assert.doesNotMatch(digest.summaryBullets.join("\n"), /海外 0 起|国内与海外融资事件/);
  assert.match(markdown, /## 中国融资概览/);
  assert.doesNotMatch(markdown, /## 海外融资概览/);
});

test("buildWeeklyDigest creates healthcare digest from medical events", () => {
  const digest = buildWeeklyDigest([...events, financingEvent({
    region: "CN",
    companyName: "康宁医疗",
    displayName: "康宁医疗",
    industry: "医疗器械",
    financingDate: "2026-07-02",
    financingRound: "A轮",
    financingAmount: "5000万元",
    investors: ["医疗基金"],
    summary: "研发医院手术设备。",
    sourceUrls: ["https://example.cn/med"],
    evidenceLevel: "strong",
    status: "published"
  }), financingEvent({
    region: "OVERSEAS",
    companyName: "CareLoop",
    displayName: "CareLoop",
    industry: "healthcare AI",
    financingDate: "2026-07-01",
    financingRound: "Seed",
    financingAmount: "$8M",
    investors: ["Health Fund"],
    summary: "Patient care workflow software.",
    sourceUrls: ["https://example.com/careloop"],
    evidenceLevel: "strong",
    status: "published"
  })], { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });

  assert.equal(digest.variant, "healthcare");
  assert.equal(digest.region, "all");
  assert.match(digest.id, /^weekly_healthcare_financing_/);
  assert.match(digest.title, /^医疗行业周报｜2026-07-02｜/);
  assert.deepEqual(digest.keyCompanies.map((event) => event.companyName).sort(), ["CareLoop", "康宁医疗"]);
  assert.match(digest.summaryBullets[0], /医疗健康相关融资事件/);
});

test("buildWeeklyDigest renders healthcare copy without empty US sections when only CN medical events exist", () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    companyName: "康宁医疗",
    displayName: "康宁医疗",
    industry: "医疗器械",
    financingRound: "A轮",
    financingAmount: "5000万元",
    summary: "研发医院手术设备。"
  }], { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });
  const markdown = renderWeeklyDigestMarkdown(digest);

  assert.match(digest.summaryBullets[0], /均为中国事件/);
  assert.doesNotMatch(digest.summaryBullets.join("\n"), /海外 0 起/);
  assert.match(markdown, /## 中国医疗融资概览/);
  assert.doesNotMatch(markdown, /## 海外医疗融资概览/);
  assert.doesNotMatch(markdown, /海外 0 起|国内与海外本周/);
  assert.match(markdown, /中国医疗健康本周共 1 起事件/);
});

test("selectTopAmountEvents sorts by normalized financing amount", () => {
  const selected = selectTopAmountEvents([{
    companyName: "求之科技",
    financingAmount: "超1亿美元"
  }, {
    companyName: "星辰技术",
    financingAmount: "40亿人民币"
  }, {
    companyName: "硅羽科技",
    financingAmount: "数亿元"
  }, {
    companyName: "拉索生物",
    financingAmount: "3600万元"
  }], { limit: 4 });

  assert.deepEqual(selected.map((event) => event.companyName), [
    "星辰技术",
    "求之科技",
    "硅羽科技",
    "拉索生物"
  ]);
});

test("buildWeeklyDigest orders primary recent financing before backfill companies", () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    financingDate: "2026-07-02",
    isBackfill: false
  }, {
    ...events[1],
    displayName: "Backfill AI",
    companyName: "Backfill AI",
    createdAt: "2026-07-03T00:00:00.000Z",
    isBackfill: true,
    backfillReason: "最近入库公司融资信息补足"
  }], { from: "2026-06-26", to: "2026-07-02", keyCompanies: 2 });

  assert.equal(digest.keyCompanies[0].companyName, "可立点科技");
  assert.equal(digest.keyCompanies[1].isBackfill, true);
});

test("buildWeeklyDigest counts backfill events in regional report pools", () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    isBackfill: false
  }, {
    ...events[1],
    isBackfill: true,
    backfillReason: "最近入库公司融资信息补足"
  }], { from: "2026-06-26", to: "2026-07-02", keyCompanies: 2 });

  assert.equal(digest.cnEvents.length, 1);
  assert.equal(digest.overseasEvents.length, 1);
  assert.equal(digest.overseasTopAmountEvents.length, 1);
  assert.equal(digest.backfillEvents.length, 1);
  assert.match(digest.summaryBullets[0], /国内 1 起，海外 1 起/);
});

test("renderWeeklyDigestMarkdown and HTML include core email sections", () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" });
  const markdown = renderWeeklyDigestMarkdown(digest);
  const html = renderWeeklyDigestHtml(digest);

  assert.match(markdown, /## 本周摘要/);
  assert.match(markdown, /## 关键信号/);
  assert.match(markdown, /## 专题方向/);
  assert.match(markdown, /## 活跃投资机构/);
  assert.match(markdown, /## 早期创业动向/);
  assert.match(markdown, /## 国内融资概览/);
  assert.match(markdown, /## 海外融资概览/);
  assert.match(markdown, /可立点科技/);
  assert.match(html, /<h1>/);
  assert.match(html, /Example AI/);
});

test("renderWeeklyDigestMarkdown omits China sections for US-only digest", () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "OVERSEAS"), {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "us"
  });
  const markdown = renderWeeklyDigestMarkdown(digest);

  assert.match(markdown, /## 海外融资概览/);
  assert.match(markdown, /## 本周海外行业观察/);
  assert.match(markdown, /## 海外关键信号/);
  assert.match(markdown, /## 海外活跃投资机构/);
  assert.match(markdown, /## 海外早期创业动向/);
  assert.doesNotMatch(markdown, /## 国内融资概览/);
  assert.doesNotMatch(markdown, /中国大额融资|中国Seed|国内融资/);
});

test("renderWeeklyDigestMarkdown omits US sections for CN-only digest", () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "CN"), {
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "cn"
  });
  const markdown = renderWeeklyDigestMarkdown(digest);

  assert.match(markdown, /## 中国融资概览/);
  assert.match(markdown, /## 本周中国行业观察/);
  assert.match(markdown, /## 中国关键信号/);
  assert.match(markdown, /## 中国活跃投资机构/);
  assert.doesNotMatch(markdown, /## 海外融资概览/);
  assert.doesNotMatch(markdown, /海外大额融资|海外Seed|海外投资趋势/);
});
