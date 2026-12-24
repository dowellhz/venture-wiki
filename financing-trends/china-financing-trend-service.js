"use strict";

const {
  formatInvestmentThemesForPrompt,
  formatIndustryResearchPromptContext,
  getIndustryResearchProfile,
  inspectFinalReportArtifact
} = require("../financing-analysis/public.js");
const { normalizeDateWindow } = require("../weekly-financing/weekly-financing-data-service.js");
const {
  formatAmountBandStats,
  formatCapitalConcentration,
  formatCnyAmount,
  formatCompactEventList,
  formatEventList,
  formatIndustryStats,
  formatIndustryRoundMatrix,
  formatInvestorStats,
  formatMonthlyStats,
  formatRoundStats
} = require("./china-financing-trend-formatters.js");
const {
  buildFinancingTrendStatistics,
  normalizeRoundGroup
} = require("./financing-trend-statistics.js");

function buildChinaFinancingTrendDigest(events = [], options = {}) {
  const window = normalizeDateWindow(options);
  const safeEvents = (Array.isArray(events) ? events : []).filter((event) => event && event.region === "CN");
  const digest = {
    id: `china_financing_trend_${window.fromDate}_${window.toDate}`,
    from: window.fromDate,
    to: window.toDate,
    title: `中国投融资趋势观察（${window.fromDate} 至 ${window.toDate}）`,
    region: "CN",
    ...buildFinancingTrendStatistics(safeEvents, options),
    generatedAt: (options.now instanceof Date ? options.now : new Date()).toISOString()
  };
  digest.summaryBullets = buildSummaryBullets(digest);
  return digest;
}

function buildChinaFinancingTrendPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "monthly", variant: "cn" });
  return [
    "请基于以下系统结构化样本，生成中文 Markdown 中国投融资趋势研究报告。",
    "",
    "重要限制：",
    "- 不要从零发现融资事件；只能基于输入样本做趋势分析。",
    "- 可以补充行业背景和公开信息，但必须提供来源 URL。",
    "- 必须明确说明样本偏差：本报告代表系统库内样本，不等同于全市场完整统计。",
    "- ‘样本口径与偏差’只保留样本来源、覆盖范围和统计定义；详细的‘已知偏差’放在靠后的‘风险与待核验信息’下，且同一偏差不要重复书写。",
    "- 对金额趋势要区分「披露金额样本」和「未披露金额样本」，不要把未披露金额当作 0 推导市场规模。",
    "- 大额样本和早期样本都要分析，避免只围绕头部融资公司。",
    "- 必须分析金额分层、Top 5/Top 10 资本集中度、活跃投资机构以及行业与轮次交叉结构。",
    "- 活跃机构的涉及金额只是其参与交易金额之和，不代表该机构实际出资额。",
    "- 必须使用系统投资分析框架解释融资共性、资本结构、因果链、价值链迁移、赢家形态和反向证据。",
    "- 不得生成未来跟踪清单、投资经理任务或逐家公司重复的待验证事项。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    `样本数：${digest.eventCount || 0}`,
    `披露或可估算金额样本数：${digest.disclosedAmountCount || 0}`,
    `披露或可估算金额合计：${formatCnyAmount(digest.totalDisclosedAmountCny)}`,
    "",
    digest.industryResearch
      ? formatIndustryResearchPromptContext(digest.industryResearch)
      : "行业研究结构化快照不可用；不得据此编造历史变化、精确金额或需求侧结论。",
    "",
    "## 系统投资分析计划",
    formatInvestmentThemesForPrompt(digest.investmentThemes) || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "## 月度分布",
    formatMonthlyStats(digest.monthlyStats),
    "",
    "## 行业分布 Top 20",
    formatIndustryStats(digest.industryStats),
    "",
    "## 轮次结构",
    formatRoundStats(digest.roundStats),
    "",
    "## 金额区间与资本集中度",
    formatAmountBandStats(digest.amountBandStats),
    formatCapitalConcentration(digest.capitalConcentration),
    "",
    "## 活跃投资机构 Top 30",
    formatInvestorStats(digest.investorStats),
    "",
    "## 行业与轮次交叉",
    formatIndustryRoundMatrix(digest.industryRoundMatrix),
    "",
    "## 大额融资样本 Top 30",
    formatEventList(digest.topAmountEvents),
    "",
    "## Seed/天使/Pre-A/A 轮早期样本 Top 30",
    formatEventList(digest.earlyStageEvents),
    "",
    "## 最近代表性样本",
    formatEventList(digest.recentEvents),
    "",
    "## 完整结构化样本",
    formatCompactEventList(digest.allEvents)
  ].join("\n");
}

function inspectChinaFinancingTrendReport(report = "", options = {}) {
  const text = normalizeChinaFinancingTrendReportHeadings(report);
  const finalArtifact = inspectFinalReportArtifact(text, options.generation);
  const required = getIndustryResearchProfile({ cadence: "monthly", variant: "cn" }).headings;
  const currentMissing = findMissingHeadings(text, required);
  const legacyMissing = findMissingHeadings(text, REQUIRED_CHINA_FINANCING_TREND_HEADINGS);
  const missing = legacyMissing.length === 0 ? [] : currentMissing;
  const forbidden = ["未来六个月观察"].filter((heading) => new RegExp(`^#\\s*${escapeRegExp(heading)}\\s*$`, "m").test(text));
  const hasUrl = /https?:\/\//i.test(text);
  return {
    ok: missing.length === 0 && forbidden.length === 0 && hasUrl && finalArtifact.ok,
    missingHeadings: missing,
    forbiddenHeadings: forbidden,
    hasUrl,
    artifactFindings: finalArtifact.blockingFindings,
    reason: !finalArtifact.ok
      ? finalArtifact.reason
      : missing.length
      ? `缺少章节：${missing.join("、")}`
      : forbidden.length ? `包含不应出现的章节：${forbidden.join("、")}` : hasUrl ? "" : "缺少参考来源 URL"
  };
}

function normalizeChinaFinancingTrendReportHeadings(report = "") {
  let text = String(report || "").trim();
  if (!text) return "";
  text = text.replace(/^#{1,6}\s*#?\s*年度融资概览\s*$/m, "# 阶段融资概览");
  for (const heading of [
    ...CURRENT_CHINA_FINANCING_TREND_HEADINGS,
    ...REQUIRED_CHINA_FINANCING_TREND_HEADINGS
  ]) {
    const pattern = new RegExp(`^#{1,6}\\s*#?\\s*${escapeRegExp(heading)}\\s*$`, "m");
    text = text.replace(pattern, `# ${heading}`);
  }
  return text;
}

const REQUIRED_CHINA_FINANCING_TREND_HEADINGS = [
  "摘要",
  "样本口径与偏差",
  "阶段融资概览",
  "行业趋势",
  "轮次与创业阶段",
  "大额融资与资本集中",
  "早期创业动向",
  "投资含义与反向证据",
  "风险与待核验信息",
  "参考来源"
];

const CURRENT_CHINA_FINANCING_TREND_HEADINGS = getIndustryResearchProfile({
  cadence: "monthly",
  variant: "cn"
}).headings;

function buildSummaryBullets(digest = {}) {
  const topIndustries = (digest.industryStats || []).slice(0, 5).map((item) => item.industry).join("、") || "未分类";
  const topCompanies = (digest.topAmountEvents || []).slice(0, 5).map((event) => event.companyName).join("、") || "暂无";
  return [
    `系统样本覆盖 ${digest.eventCount || 0} 起中国融资事件，其中 ${digest.disclosedAmountCount || 0} 起披露或可估算金额。`,
    `样本披露金额合计 ${formatCnyAmount(digest.totalDisclosedAmountCny)}，头部融资公司包括 ${topCompanies}。`,
    `样本高频行业包括 ${topIndustries}。`,
    "该报告为系统库样本趋势分析，不等同于全市场完整投融资统计。"
  ];
}

function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMissingHeadings(report = "", headings = []) {
  return headings.filter((heading) => !new RegExp(`^#\\s*${escapeRegExp(heading)}\\s*$`, "m").test(report));
}

module.exports = {
  buildChinaFinancingTrendDigest,
  buildChinaFinancingTrendPrompt,
  inspectChinaFinancingTrendReport,
  normalizeChinaFinancingTrendReportHeadings,
  normalizeRoundGroup,
  formatCnyAmount
};
