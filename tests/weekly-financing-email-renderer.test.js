const test = require("node:test");
const assert = require("node:assert/strict");

const {
  renderWeeklyDigestMarkdown,
  renderWeeklyDigestHtml,
  renderCompanyMarkdown
} = require("../weekly-financing/weekly-financing-email-renderer.js");
const {
  renderWeeklyDigestSummaryMarkdown,
  renderWeeklyDigestSummaryHtml
} = require("../weekly-financing/weekly-financing-email-summary-renderer.js");

test("weekly financing email renderer renders compare markdown sections from digest data", () => {
  const markdown = renderWeeklyDigestMarkdown(createDigest());

  assert.match(markdown, /^# 本周国内与海外投融资对照/m);
  assert.match(markdown, /2026-06-26 至 2026-07-02/);
  assert.match(markdown, /## 本周摘要/);
  assert.match(markdown, /- 国内 1 起，海外 1 起/);
  assert.match(markdown, /## 关键信号/);
  assert.match(markdown, /活跃机构：Alpha Ventures 连续出手/);
  assert.match(markdown, /## 趋势快照/);
  assert.match(markdown, /行业分布：AI infrastructure\(2\)、机器人\(1\)/);
  assert.match(markdown, /## 专题方向/);
  assert.match(markdown, /### AI infrastructure/);
  assert.match(markdown, /Example AI；Series A；\$20M；Builds deployment tooling for AI agents\./);
  assert.match(markdown, /## 活跃投资机构/);
  assert.match(markdown, /Alpha Ventures：2 起；方向：AI infrastructure、AI agents/);
  assert.match(markdown, /## 早期创业动向/);
  assert.match(markdown, /### Seed agents/);
  assert.match(markdown, /## 值得重点关注/);
  assert.match(markdown, /### Example AI｜海外｜AI infrastructure｜Series A｜\$20M/);
  assert.match(markdown, /为什么值得关注：验证企业 agent 部署需求/);
  assert.match(markdown, /## 国内融资概览/);
  assert.match(markdown, /### 机器人/);
  assert.match(markdown, /可立点科技；战略融资；未披露；投资方：力合科创/);
  assert.match(markdown, /## 海外融资概览/);
  assert.match(markdown, /### AI infrastructure/);
  assert.match(markdown, /## 非手工 海外公司补充/);
  assert.match(markdown, /Backfill AI｜海外｜AI tools/);
  assert.match(markdown, /## 本周行业观察/);
  assert.match(markdown, /AI infrastructure 本周出现 2 起融资事件，国内与海外均有融资事件/);
  assert.doesNotMatch(markdown, /跟踪清单|跟踪的问题/);
});

test("weekly financing email renderer renders compact summary for email body", () => {
  const markdown = renderWeeklyDigestSummaryMarkdown(createDigest());

  assert.match(markdown, /^# 本周国内与海外投融资对照邮件/m);
  assert.match(markdown, /## 摘要/);
  assert.match(markdown, /## 重点公司/);
  assert.match(markdown, /完整速递内容已生成 PDF/);
  assert.doesNotMatch(markdown, /## 国内融资概览/);
});

test("weekly financing summary email html uses report-style layout", () => {
  const html = renderWeeklyDigestSummaryHtml(createDigest());

  assert.match(html, /<div class="hero">/);
  assert.match(html, /<h1>本周国内与海外投融资对照邮件<\/h1>/);
  assert.match(html, /<p class="period">\(2026-06-26 至 2026-07-02\)<\/p>/);
  assert.match(html, /<div class="accent"><\/div>/);
  assert.match(html, /<section class="section">\n<h2>摘要<\/h2>\n<ul>/);
  assert.match(html, /<section class="section">\n<h2>资本趋势<\/h2>\n<ul>/);
  assert.match(html, /<section class="section">\n<h2>重点公司<\/h2>\n<ul>/);
  assert.doesNotMatch(html, /<ul><li>.*<\/li><\/ul>\n<ul><li>/s);
});

test("weekly financing summary email uses single-region lead copy when US data is absent", () => {
  const html = renderWeeklyDigestSummaryHtml({
    ...createDigest(),
    variant: "cn",
    region: "cn",
    cnEvents: [createCnEvent()],
    overseasEvents: [],
    trendSnapshot: {
      totalEvents: 1,
      disclosedCount: 1
    }
  });

  assert.match(html, /本周共跟踪到 1 起值得关注的中国融资事件，1 起披露了融资金额。/);
  assert.doesNotMatch(html, /海外 0 起/);
  assert.doesNotMatch(html, /中国内/);
});

test("weekly financing email renderer renders US-only markdown without China sections", () => {
  const markdown = renderWeeklyDigestMarkdown({
    ...createDigest(),
    variant: "us",
    region: "us",
    title: "本周海外投融资观察",
    keyCompanies: [createUsEvent()],
    cnEvents: [],
    backfillEvents: [],
    industryGroups: [{ name: "AI infrastructure", events: [createUsEvent()] }]
  });

  assert.match(markdown, /^# 本周海外投融资观察/m);
  assert.match(markdown, /## 海外关键信号/);
  assert.match(markdown, /## 海外趋势快照/);
  assert.match(markdown, /## 海外专题方向/);
  assert.match(markdown, /## 海外活跃投资机构/);
  assert.match(markdown, /## 海外早期创业动向/);
  assert.match(markdown, /## 海外融资概览/);
  assert.match(markdown, /## 本周海外行业观察/);
  assert.match(markdown, /AI infrastructure 本周出现 1 起海外融资事件/);
  assert.doesNotMatch(markdown, /## 国内融资概览/);
  assert.doesNotMatch(markdown, /## 中国融资概览/);
});

test("weekly financing email renderer renders CN-only markdown without US sections", () => {
  const markdown = renderWeeklyDigestMarkdown({
    ...createDigest(),
    variant: "cn",
    region: "cn",
    title: "本周中国投融资观察",
    keyCompanies: [createCnEvent()],
    overseasEvents: [],
    backfillEvents: [],
    industryGroups: [{ name: "机器人", events: [createCnEvent()] }]
  });

  assert.match(markdown, /^# 本周中国投融资观察/m);
  assert.match(markdown, /## 中国关键信号/);
  assert.match(markdown, /## 中国趋势快照/);
  assert.match(markdown, /## 中国专题方向/);
  assert.match(markdown, /## 中国活跃投资机构/);
  assert.match(markdown, /## 中国早期创业动向/);
  assert.match(markdown, /## 中国融资概览/);
  assert.match(markdown, /## 本周中国行业观察/);
  assert.match(markdown, /机器人 本周出现 1 起中国融资事件/);
  assert.doesNotMatch(markdown, /## 海外融资概览/);
  assert.doesNotMatch(markdown, /## 本周海外行业观察/);
});

test("weekly financing email renderer includes default empty-state copy", () => {
  const markdown = renderWeeklyDigestMarkdown({
    from: "2026-06-26",
    to: "2026-07-02"
  });

  assert.match(markdown, /本周暂未形成明确异常信号/);
  assert.match(markdown, /本周融资事件较少，暂不形成稳定趋势快照/);
  assert.match(markdown, /本周暂未形成清晰专题方向/);
  assert.match(markdown, /本周暂无可统计的高频投资机构/);
  assert.match(markdown, /本周暂无足够 Seed\/A 轮事件形成早期创业动向/);
  assert.match(markdown, /本周暂无足够来源支撑的重点公司/);
  assert.match(markdown, /本周暂无可确认的国内融资事件/);
  assert.match(markdown, /本周暂无可确认的海外融资事件/);
  assert.match(markdown, /本周可确认事件较少，暂不形成明确行业趋势/);
});

test("weekly financing email renderer escapes HTML and linkifies URLs", () => {
  const html = renderWeeklyDigestHtml({
    ...createDigest(),
    subject: "Digest <unsafe>",
    title: "Title <script>alert(1)</script>",
    summaryBullets: ["Visit https://example.com/report?a=1&b=2 <now>"],
    keyCompanies: [{
      ...createUsEvent(),
      displayName: "Bad <b>Co</b>",
      summary: "Uses <img src=x onerror=alert(1)> safely"
    }]
  });

  assert.match(html, /<!doctype html>/);
  assert.match(html, /<title>Digest &lt;unsafe&gt;<\/title>/);
  assert.match(html, /<h1>Title &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h1>/);
  assert.match(html, /Bad &lt;b&gt;Co&lt;\/b&gt;/);
  assert.match(html, /Uses &lt;img src=x onerror=alert\(1\)&gt; safely/);
  assert.match(html, /<a href="https:\/\/example\.com\/report\?a=1&amp;b=2">https:\/\/example\.com\/report\?a=1&amp;b=2<\/a>/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /<img src=x/);
});

test("weekly financing email renderer converts headings and lists to HTML tags", () => {
  const html = renderWeeklyDigestHtml(createDigest());

  assert.match(html, /<h1>本周国内与海外投融资对照<\/h1>/);
  assert.match(html, /<h2>本周摘要<\/h2>/);
  assert.match(html, /<h3>AI infrastructure<\/h3>/);
  assert.match(html, /<ul><li>国内 1 起，海外 1 起<\/li><\/ul>/);
  assert.match(html, /<ol><li>AI infrastructure 本周出现 2 起融资事件，国内与海外均有融资事件/);
});

test("renderCompanyMarkdown renders complete company details", () => {
  const markdown = renderCompanyMarkdown(createUsEvent()).join("\n");

  assert.match(markdown, /^### Example AI｜海外｜AI infrastructure｜Series A｜\$20M/);
  assert.match(markdown, /投资方：Alpha Ventures、Seed Fund/);
  assert.match(markdown, /一句话：Builds deployment tooling for AI agents\./);
  assert.match(markdown, /为什么值得关注：验证企业 agent 部署需求/);
  assert.match(markdown, /来源：https:\/\/example.com\/funding ; https:\/\/example.com\/profile ; https:\/\/example.com\/deck/);
  assert.doesNotMatch(markdown, /ignored/);
});

test("renderCompanyMarkdown removes internal source references from source line", () => {
  const markdown = renderCompanyMarkdown({
    ...createUsEvent(),
    sourceUrls: [
      "weekly_event_radar_entry_entry_mr3g6j8m_uhbmx",
      "https://example.com/public",
      "us-company-radar://manual/example"
    ]
  }).join("\n");

  assert.match(markdown, /来源：https:\/\/example.com\/public/);
  assert.doesNotMatch(markdown, /weekly_event_radar_entry/);
  assert.doesNotMatch(markdown, /us-company-radar:\/\/manual/);
});

test("renderCompanyMarkdown renders backfill prefix and fallback fields", () => {
  const markdown = renderCompanyMarkdown({
    isBackfill: true,
    companyName: "Mystery Co",
    region: "CN"
  }).join("\n");

  assert.match(markdown, /^### 补充｜Mystery Co｜中国｜未分类｜轮次未披露｜金额未披露/);
  assert.match(markdown, /投资方：未披露/);
  assert.match(markdown, /来源：待核验/);
});

test("weekly financing email renderer removes internal source references from backfill report", () => {
  const markdown = renderWeeklyDigestMarkdown({
    ...createDigest(),
    backfillEvents: [{
      ...createBackfillEvent(),
      sourceUrls: ["weekly_event_radar_entry_entry_mr3g6j8m_uhbmx"]
    }]
  });

  assert.match(markdown, /### Backfill AI｜海外｜AI tools/);
  assert.match(markdown, /来源：待核验/);
  assert.doesNotMatch(markdown, /weekly_event_radar_entry/);
});

function createDigest() {
  return {
    variant: "compare",
    title: "本周国内与海外投融资对照",
    subject: "本周国内与海外投融资对照邮件",
    from: "2026-06-26",
    to: "2026-07-02",
    summaryBullets: ["国内 1 起，海外 1 起", "AI infrastructure 保持活跃"],
    signalAlerts: [{ title: "活跃机构", detail: "Alpha Ventures 连续出手" }],
    trendSnapshot: {
      totalEvents: 2,
      summary: "本周披露事件集中在 AI 与机器人。",
      topIndustries: [{ name: "AI infrastructure", count: 2 }, { name: "机器人", count: 1 }],
      topInvestors: [{ name: "Alpha Ventures", count: 2 }],
      earlyStageCount: 1,
      disclosedCount: 1
    },
    thematicSections: [{
      name: "AI infrastructure",
      takeaway: "AI 基础设施融资集中。",
      count: 2,
      companies: [createUsEvent()]
    }],
    investorActivity: [{
      name: "Alpha Ventures",
      count: 2,
      industries: ["AI infrastructure", "AI agents"],
      companies: ["Example AI", "AgentOps"]
    }],
    earlyStageThemes: [{
      name: "Seed agents",
      takeaway: "企业 agent 仍有早期融资。",
      count: 1,
      companies: [{
        companyName: "AgentOps",
        financingRound: "Seed",
        financingAmount: "$5M",
        summary: "Operations workflow agents"
      }]
    }],
    keyCompanies: [createUsEvent(), createCnEvent()],
    cnEvents: [createCnEvent()],
    overseasEvents: [createUsEvent()],
    backfillEvents: [createBackfillEvent()],
    industryGroups: [{
      name: "AI infrastructure",
      events: [createUsEvent(), createCnEvent()]
    }],
  };
}

function createUsEvent() {
  return {
    region: "OVERSEAS",
    companyName: "Example AI",
    displayName: "Example AI",
    industry: "AI infrastructure",
    financingRound: "Series A",
    financingAmount: "$20M",
    investors: ["Alpha Ventures", "Seed Fund"],
    summary: "Builds deployment tooling for AI agents.",
    whyItMatters: "验证企业 agent 部署需求",
    sourceUrls: [
      "https://example.com/funding",
      "https://example.com/profile",
      "https://example.com/deck",
      "https://example.com/ignored"
    ]
  };
}

function createCnEvent() {
  return {
    region: "CN",
    companyName: "可立点科技",
    displayName: "可立点科技",
    industry: "机器人",
    financingRound: "战略融资",
    financingAmount: "未披露",
    investors: ["力合科创"],
    summary: "面向银发经济的具身智能机器人公司。",
    sourceUrls: ["https://example.cn/news"]
  };
}

function createBackfillEvent() {
  return {
    region: "OVERSEAS",
    companyName: "Backfill AI",
    displayName: "Backfill AI",
    industry: "AI tools",
    financingRound: "Seed",
    financingAmount: "$3M",
    investors: ["Operator Fund"],
    ingestedAt: "2026-07-01T00:00:00.000Z",
    summary: "Recently ingested AI tooling company.",
    sourceUrls: ["https://example.com/backfill"]
  };
}
