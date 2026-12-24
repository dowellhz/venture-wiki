"use strict";

const {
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
} = require("./weekly-financing-email-sections.js");
const { renderWeeklyMarkdownHtml } = require("./weekly-financing-email-html-renderer.js");
const { normalizeWeeklyDigestRegion } = require("./weekly-financing-region.js");

function renderWeeklyDigestMarkdown(digest = {}) {
  digest = normalizeWeeklyDigestRegion(digest);
  if (isAiDigest(digest)) return renderAiWeeklyDigestMarkdown(digest);
  if (isHealthcareDigest(digest)) return renderHealthcareWeeklyDigestMarkdown(digest);
  if (isOverseasOnlyDigest(digest)) return renderUsWeeklyDigestMarkdown(digest);
  if (isCnOnlyDigest(digest)) return renderCnWeeklyDigestMarkdown(digest);
  return renderCompareWeeklyDigestMarkdown(digest);
}

function renderCompareWeeklyDigestMarkdown(digest = {}) {
  const lines = [
    `# ${digest.title || "本周国内与海外投融资对照"}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 本周摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 融资共性与资本趋势",
    "",
    ...renderInvestmentThemes(digest.investmentThemes),
    "",
    "## 关键信号",
    "",
    ...bulletList(renderSignalAlertLines(digest.signalAlerts)),
    "",
    "## 趋势快照",
    "",
    ...bulletList(renderTrendSnapshotLines(digest.trendSnapshot)),
    "",
    "## 专题方向",
    "",
    ...renderThematicSections(digest.thematicSections),
    "",
    "## 活跃投资机构",
    "",
    ...renderInvestorActivity(digest.investorActivity),
    "",
    "## 早期创业动向",
    "",
    ...renderEarlyStageThemes(digest.earlyStageThemes),
    "",
    "## 值得重点关注",
    "",
    ...(digest.keyCompanies?.length ? digest.keyCompanies.flatMap(renderCompanyMarkdown) : ["本周暂无足够来源支撑的重点公司。"]),
    "",
    "## 国内融资概览",
    "",
    ...renderRegionOverview(digest.cnEvents, "国内"),
    "",
    "## 海外融资概览",
    "",
    ...renderRegionOverview(digest.overseasEvents, "海外"),
    "",
    ...(digest.backfillEvents?.length ? [
      "## 非手工 海外公司补充",
      "",
      ...digest.backfillEvents.flatMap(renderBackfillCompanyMarkdown),
      ""
    ] : []),
    "## 本周行业观察",
    "",
    ...numberedList(buildIndustryObservationLines(digest)),
    "",
    "## 深度报告",
    "",
    "完整 Deep Research 报告生成后，可在本周国内与海外对照周报产物目录查看 `research-report.md`；未运行 Deep Research 时，请先使用 `research-prompt.md` 生成报告。"
  ];
  return compactMarkdown(lines);
}

function renderCnWeeklyDigestMarkdown(digest = {}) {
  const lines = [
    `# ${digest.title || "本周中国投融资观察"}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 本周摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 融资共性与资本趋势",
    "",
    ...renderInvestmentThemes(digest.investmentThemes),
    "",
    "## 中国关键信号",
    "",
    ...bulletList(renderSignalAlertLines(digest.signalAlerts)),
    "",
    "## 中国趋势快照",
    "",
    ...bulletList(renderTrendSnapshotLines(digest.trendSnapshot)),
    "",
    "## 中国专题方向",
    "",
    ...renderThematicSections(digest.thematicSections),
    "",
    "## 中国活跃投资机构",
    "",
    ...renderInvestorActivity(digest.investorActivity),
    "",
    "## 中国早期创业动向",
    "",
    ...renderEarlyStageThemes(digest.earlyStageThemes),
    "",
    "## 值得重点关注",
    "",
    ...(digest.keyCompanies?.length ? digest.keyCompanies.flatMap(renderCompanyMarkdown) : ["本周暂无足够来源支撑的中国重点公司。"]),
    "",
    "## 中国融资概览",
    "",
    ...renderRegionOverview(digest.cnEvents, "中国"),
    "",
    ...(digest.backfillEvents?.length ? [
      "## 中国融资补充",
      "",
      ...digest.backfillEvents.flatMap(renderBackfillCompanyMarkdown),
      ""
    ] : []),
    "## 本周中国行业观察",
    "",
    ...numberedList(buildIndustryObservationLines(digest)),
    "",
    "## 深度报告",
    "",
    "完整 Deep Research 报告生成后，可在本周中国周报产物目录查看 `research-report.md`；未运行 Deep Research 时，请先使用 `research-prompt.md` 生成报告。"
  ];
  return compactMarkdown(lines);
}

function renderUsWeeklyDigestMarkdown(digest = {}) {
  const lines = [
    `# ${digest.title || "本周海外投融资观察"}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 本周摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 融资共性与资本趋势",
    "",
    ...renderInvestmentThemes(digest.investmentThemes),
    "",
    "## 海外关键信号",
    "",
    ...bulletList(renderSignalAlertLines(digest.signalAlerts)),
    "",
    "## 海外趋势快照",
    "",
    ...bulletList(renderTrendSnapshotLines(digest.trendSnapshot)),
    "",
    "## 海外专题方向",
    "",
    ...renderThematicSections(digest.thematicSections),
    "",
    "## 海外活跃投资机构",
    "",
    ...renderInvestorActivity(digest.investorActivity),
    "",
    "## 海外早期创业动向",
    "",
    ...renderEarlyStageThemes(digest.earlyStageThemes),
    "",
    "## 值得重点关注",
    "",
    ...(digest.keyCompanies?.length ? digest.keyCompanies.flatMap(renderCompanyMarkdown) : ["本周暂无足够来源支撑的海外重点公司。"]),
    "",
    "## 海外融资概览",
    "",
    ...renderRegionOverview(digest.overseasEvents, "海外"),
    "",
    ...(digest.backfillEvents?.length ? [
      "## 非手工 海外公司补充",
      "",
      ...digest.backfillEvents.flatMap(renderBackfillCompanyMarkdown),
      ""
    ] : []),
    "## 本周海外行业观察",
    "",
    ...numberedList(buildIndustryObservationLines(digest)),
    "",
    "## 深度报告",
    "",
    "完整 Deep Research 报告生成后，可在本周海外周报产物目录查看 `research-report.md`；未运行 Deep Research 时，请先使用 `research-prompt.md` 生成报告。"
  ];
  return compactMarkdown(lines);
}

function renderHealthcareWeeklyDigestMarkdown(digest = {}) {
  const lines = [
    `# ${digest.title || "本周医疗行业周报"}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 本周摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 融资共性与资本趋势",
    "",
    ...renderInvestmentThemes(digest.investmentThemes),
    "",
    "## 医疗关键信号",
    "",
    ...bulletList(renderSignalAlertLines(digest.signalAlerts)),
    "",
    "## 医疗趋势快照",
    "",
    ...bulletList(renderTrendSnapshotLines(digest.trendSnapshot)),
    "",
    "## 医疗细分方向",
    "",
    ...renderThematicSections(digest.thematicSections),
    "",
    "## 医疗活跃投资机构",
    "",
    ...renderInvestorActivity(digest.investorActivity),
    "",
    "## 医疗早期创业动向",
    "",
    ...renderEarlyStageThemes(digest.earlyStageThemes),
    "",
    "## 值得重点关注",
    "",
    ...(digest.keyCompanies?.length ? digest.keyCompanies.flatMap(renderCompanyMarkdown) : ["本周暂无足够来源支撑的医疗重点公司。"]),
    "",
    ...(digest.cnEvents?.length ? [
      "## 中国医疗融资概览",
      "",
      ...renderRegionOverview(digest.cnEvents, "中国医疗"),
      ""
    ] : []),
    ...(digest.overseasEvents?.length ? [
      "## 海外医疗融资概览",
      "",
      ...renderRegionOverview(digest.overseasEvents, "海外医疗"),
      ""
    ] : []),
    "## 本周医疗行业观察",
    "",
    ...numberedList(buildIndustryObservationLines(digest)),
    "",
    "## 深度报告",
    "",
    "完整 Deep Research 报告生成后，可在本周医疗行业周报产物目录查看 `research-report.md`；未运行 Deep Research 时，请先使用 `research-prompt.md` 生成报告。"
  ];
  return compactMarkdown(lines);
}

function renderAiWeeklyDigestMarkdown(digest = {}) {
  const lines = [
    `# ${digest.title || "本周 AI 行业周报"}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 本周摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 融资共性与资本趋势",
    "",
    ...renderInvestmentThemes(digest.investmentThemes),
    "",
    "## AI 关键信号",
    "",
    ...bulletList(renderSignalAlertLines(digest.signalAlerts)),
    "",
    "## AI 融资趋势快照",
    "",
    ...bulletList(renderTrendSnapshotLines(digest.trendSnapshot)),
    "",
    "## 模型、基础设施与应用层",
    "",
    ...renderThematicSections(digest.thematicSections),
    "",
    "## 活跃投资机构",
    "",
    ...renderInvestorActivity(digest.investorActivity),
    "",
    "## 早期创业动向",
    "",
    ...renderEarlyStageThemes(digest.earlyStageThemes),
    "",
    "## 重点 AI 公司",
    "",
    ...(digest.keyCompanies?.length ? digest.keyCompanies.flatMap(renderCompanyMarkdown) : ["本周暂无高置信度 AI 主营公司融资事件。"]),
    "",
    ...(digest.cnEvents?.length ? [
      "## 中国 AI 融资概览",
      "",
      ...renderRegionOverview(digest.cnEvents, "中国 AI"),
      ""
    ] : []),
    ...(digest.overseasEvents?.length ? [
      "## 海外 AI 融资概览",
      "",
      ...renderRegionOverview(digest.overseasEvents, "海外 AI"),
      ""
    ] : []),
    "## 技术与商业化观察",
    "",
    ...numberedList(buildIndustryObservationLines(digest)),
    "",
    ...(digest.topicClassification?.warnings?.length ? [
      "## 分类运行提示",
      "",
      ...bulletList(digest.topicClassification.warnings),
      ""
    ] : []),
    "## 深度报告",
    "",
    "完整 Deep Research 报告生成后，可在本周 AI 行业周报产物目录查看 `research-report.md`；未运行 Deep Research 时，请先使用 `research-prompt.md` 生成报告。"
  ];
  return compactMarkdown(lines);
}

function renderWeeklyDigestHtml(digest = {}) {
  const markdown = renderWeeklyDigestMarkdown(digest);
  return renderWeeklyMarkdownHtml(digest, markdown);
}

function isHealthcareDigest(digest = {}) {
  return String(digest.variant || "").toLowerCase() === "healthcare";
}

function isAiDigest(digest = {}) {
  return String(digest.variant || "").toLowerCase() === "ai";
}

module.exports = {
  renderWeeklyDigestMarkdown,
  renderWeeklyDigestHtml,
  renderCompanyMarkdown
};
