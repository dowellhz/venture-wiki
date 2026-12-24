"use strict";

const { normalizeReportVariant } = require("./weekly-financing-region.js");

function renderSignalAlertLines(alerts = []) {
  if (!alerts?.length) return ["本周暂未形成明确异常信号。"];
  return alerts.map((alert) => `${alert.title || "信号"}：${alert.detail || ""}`.trim());
}

function renderTrendSnapshotLines(snapshot = {}) {
  if (!snapshot || !snapshot.totalEvents) return ["本周融资事件较少，暂不形成稳定趋势快照。"];
  const industries = (snapshot.topIndustries || []).slice(0, 3).map((item) => `${item.name}(${item.count})`).join("、") || "未形成集中方向";
  const investors = (snapshot.topInvestors || []).slice(0, 3).map((item) => `${item.name}(${item.count})`).join("、") || "暂无高频机构";
  return [
    snapshot.summary || `本周共 ${snapshot.totalEvents} 起融资事件。`,
    `行业分布：${industries}。`,
    `投资机构：${investors}。`,
    `早期融资：${snapshot.earlyStageCount || 0} 起；披露金额事件：${snapshot.disclosedCount || 0} 起。`
  ];
}

function renderThematicSections(sections = []) {
  if (!sections?.length) return ["本周暂未形成清晰专题方向。"];
  return sections.slice(0, 5).flatMap((section) => [
    `### ${section.name}`,
    "",
    section.takeaway || `${section.name} 本周出现 ${section.count || 0} 起融资。`,
    "",
    ...(section.companies?.length ? section.companies.slice(0, 4).map((company) => (
      `- ${[
        company.companyName,
        company.financingRound,
        company.financingAmount,
        company.summary
      ].filter(Boolean).join("；")}`
    )) : ["- 暂无代表公司。"]),
    ""
  ]);
}

function renderInvestmentThemes(analysis = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  if (!themes.length) {
    const warning = Array.isArray(analysis?.warnings) ? analysis.warnings[0] : "";
    return [warning || "本期暂未形成满足证据规则的跨事件融资共性。"];
  }
  return themes.slice(0, analysis?.cadence?.maxThemes || 3).flatMap((theme) => [
    `### ${theme.name}`,
    "",
    `- 融资共性：${theme.sharedPattern}`,
    `- 核心论点：${theme.oneSentenceThesis || theme.trendInterpretation}`,
    `- 证据公司：${theme.companyNames?.join("、") || "待核验"}`,
    `- 证据等级：${theme.evidenceLevel || "sample"}；置信度：${Number(theme.confidence || 0)}`,
    `- 当前状态：${investmentThemeMaturityLabel(theme.maturity)}`,
    `- 因果链：${(theme.causalChain || theme.whyNowHypotheses || []).join("；") || "待行业研究"}`,
    `- 商业机制：${theme.commercialMechanism || "待行业研究"}`,
    `- 潜在赢家形态：${theme.winnerArchetype || "待行业研究"}`,
    `- 投资含义：${theme.investorImplication}`,
    `- 反向证据：${(theme.counterEvidence || theme.counterSignals || []).join("；") || "待研究"}`,
    ""
  ]);
}

function investmentThemeMaturityLabel(value = "") {
  return ({
    candidate_new_direction: "候选新方向，待行业研究验证",
    existing_direction_shift: "已有方向的结构变化，待验证",
    established: "历史基线与研究已确认",
    uncertain: "待观察"
  })[value] || "待观察";
}

function renderInvestorActivity(investors = []) {
  if (!investors?.length) return ["本周暂无可统计的高频投资机构。"];
  return investors.slice(0, 8).map((investor) => (
    `- ${investor.name}：${investor.count || 0} 起；方向：${investor.industries?.join("、") || "未分类"}；公司：${investor.companies?.join("、") || "待核验"}`
  ));
}

function renderEarlyStageThemes(themes = []) {
  if (!themes?.length) return ["本周暂无足够 Seed/A 轮事件形成早期创业动向。"];
  return themes.slice(0, 6).flatMap((theme) => [
    `### ${theme.name}`,
    "",
    theme.takeaway || `${theme.name} 出现 ${theme.count || 0} 起早期融资。`,
    "",
    ...(theme.companies?.length ? theme.companies.slice(0, 4).map((company) => (
      `- ${[
        company.companyName,
        company.financingRound,
        company.financingAmount,
        company.summary
      ].filter(Boolean).join("；")}`
    )) : ["- 暂无代表公司。"]),
    ""
  ]);
}

function renderCompanyMarkdown(event = {}) {
  const prefix = event.isBackfill ? "补充｜" : "";
  const title = `### ${prefix}${event.displayName || event.companyName}｜${event.region === "OVERSEAS" ? "海外" : "中国"}｜${event.industry || "未分类"}｜${event.financingRound || "轮次未披露"}｜${event.financingAmount || "金额未披露"}`;
  return [
    title,
    "",
    event.investors?.length ? `投资方：${event.investors.join("、")}` : "投资方：未披露",
    "",
    event.summary ? `一句话：${event.summary}` : "",
    "",
    event.whyItMatters ? `为什么值得关注：${event.whyItMatters}` : "",
    "",
    formatSourceLine(event),
    ""
  ].filter((line) => line !== "");
}

function renderBackfillCompanyMarkdown(event = {}) {
  return [
    `### ${event.displayName || event.companyName}｜${event.region === "OVERSEAS" ? "海外" : "中国"}｜${event.industry || "未分类"}`,
    "",
    [
      event.financingRound || "",
      event.financingAmount || "",
      event.investors?.length ? `投资方：${event.investors.slice(0, 4).join("、")}` : "",
      event.ingestedAt ? `入库：${event.ingestedAt}` : ""
    ].filter(Boolean).join("；") || "融资信息：待核验",
    "",
    event.summary ? `一句话：${event.summary}` : "",
    "",
    formatSourceLine(event),
    ""
  ].filter((line) => line !== "");
}

function formatSourceLine(event = {}) {
  const publicSourceUrls = (event.sourceUrls || []).filter(isPublicSourceUrl);
  return publicSourceUrls.length
    ? `来源：${publicSourceUrls.slice(0, 3).join(" ; ")}`
    : "来源：待核验";
}

function isPublicSourceUrl(value = "") {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function renderRegionOverview(events = [], label = "") {
  if (!events?.length) return [`本周暂无可确认的${label}融资事件。`];
  const groups = new Map();
  for (const event of events) {
    const key = event.industry || "未分类";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  const lines = [];
  for (const [industry, groupEvents] of groups) {
    lines.push(`### ${industry}`);
    lines.push("");
    for (const event of groupEvents.slice(0, 12)) {
      const parts = [
        event.displayName || event.companyName,
        event.financingRound,
        event.financingAmount,
        event.investors?.length ? `投资方：${event.investors.slice(0, 4).join("、")}` : "",
        event.summary
      ].filter(Boolean);
      lines.push(`- ${parts.join("；")}`);
    }
    lines.push("");
  }
  return lines;
}

function buildIndustryObservationLines(digest = {}) {
  const groups = digest.industryGroups || [];
  if (!groups.length) return ["本周可确认事件较少，暂不形成明确行业趋势。"];
  if (isOverseasOnlyDigest(digest)) {
    return groups.slice(0, 3).map((group) => (
      `${group.name} 本周出现 ${group.events.length} 起海外融资事件，值得继续观察资金是否向真实商业化场景集中。`
    ));
  }
  if (isCnOnlyDigest(digest)) {
    return groups.slice(0, 3).map((group) => (
      `${group.name} 本周出现 ${group.events.length} 起中国融资事件，值得继续观察资金是否向真实商业化场景集中。`
    ));
  }
  return groups.slice(0, 3).map((group) => {
    const regions = new Set(group.events.map((event) => event.region));
    const regionText = regions.size > 1 ? "国内与海外均有融资事件" : regions.has("OVERSEAS") ? "海外事件较多" : "国内事件较多";
    return `${group.name} 本周出现 ${group.events.length} 起融资事件，${regionText}，值得继续观察资金是否向真实商业化场景集中。`;
  });
}

function isOverseasOnlyDigest(digest = {}) {
  return normalizeReportVariant(digest.variant || digest.region) === "overseas";
}

function isCnOnlyDigest(digest = {}) {
  return String(digest.variant || digest.region || "").toLowerCase() === "cn";
}

function bulletList(items = []) {
  return (items || []).filter(Boolean).map((item) => `- ${item}`);
}

function numberedList(items = []) {
  return (items || []).filter(Boolean).map((item, index) => `${index + 1}. ${item}`);
}

function compactMarkdown(lines = []) {
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

module.exports = {
  buildIndustryObservationLines,
  bulletList,
  compactMarkdown,
  isCnOnlyDigest,
  isOverseasOnlyDigest,
  numberedList,
  renderBackfillCompanyMarkdown,
  renderCompanyMarkdown,
  renderEarlyStageThemes,
  renderInvestorActivity,
  renderInvestmentThemes,
  renderRegionOverview,
  renderSignalAlertLines,
  renderThematicSections,
  renderTrendSnapshotLines
};
