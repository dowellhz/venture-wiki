"use strict";

const { parseFinancingAmountCny } = require("./weekly-financing-data-service.js");
const {
  formatInvestmentThemesForPrompt,
  formatIndustryResearchPromptContext
} = require("../financing-analysis/public.js");

function formatIndustryResearchContextForPrompt(digest = {}) {
  return digest.industryResearch
    ? formatIndustryResearchPromptContext(digest.industryResearch)
    : "行业研究结构化快照不可用；不得据此编造历史变化、精确金额或需求侧结论。";
}

function formatEventGroupForPrompt(events = []) {
  return (Array.isArray(events) ? events : []).map(formatEventForPrompt).join("\n\n");
}

function formatThematicSectionsForPrompt(sections = []) {
  return (Array.isArray(sections) ? sections : []).map((section, index) => [
    `## 专题 ${index + 1}: ${section.name || "未分类"}`,
    `- 事件数：${section.count || 0}`,
    `- 涉及地区：${section.regions?.length ? section.regions.join("、") : "未披露"}`,
    `- 早期融资数：${section.earlyStageCount || 0}`,
    `- 披露金额：${formatCnyAmount(section.disclosedAmountCny)}`,
    `- 判断：${section.takeaway || "待分析"}`,
    `- 代表公司：${formatPromptCompanies(section.companies)}`
  ].join("\n")).join("\n\n");
}

function formatInvestorActivityForPrompt(investors = []) {
  return (Array.isArray(investors) ? investors : []).map((investor, index) => [
    `## 投资机构 ${index + 1}: ${investor.name || "未命名机构"}`,
    `- 出手次数：${investor.count || 0}`,
    `- 地区：${investor.regions?.length ? investor.regions.join("、") : "未披露"}`,
    `- 方向：${investor.industries?.length ? investor.industries.join("、") : "未分类"}`,
    `- 阶段：${investor.stages?.length ? investor.stages.join("、") : "未披露"}`,
    `- 公司：${investor.companies?.length ? investor.companies.join("、") : "待核验"}`
  ].join("\n")).join("\n\n");
}

function formatEarlyStageThemesForPrompt(themes = []) {
  return (Array.isArray(themes) ? themes : []).map((theme, index) => [
    `## 早期主题 ${index + 1}: ${theme.name || "未分类"}`,
    `- 事件数：${theme.count || 0}`,
    `- 判断：${theme.takeaway || "待分析"}`,
    `- 代表公司：${formatPromptCompanies(theme.companies)}`
  ].join("\n")).join("\n\n");
}

function formatTrendSnapshotForPrompt(snapshot = {}) {
  if (!snapshot || !snapshot.totalEvents) return "";
  return [
    `- 周期：${snapshot.period || "weekly"} ${snapshot.from || ""} 至 ${snapshot.to || ""}`,
    `- 事件数：${snapshot.totalEvents || 0}；中国 ${snapshot.cnEvents || 0}；海外 ${snapshot.overseasEvents || 0}`,
    `- 披露金额事件：${snapshot.disclosedCount || 0}；披露总额：${formatCnyAmount(snapshot.disclosedAmountCny)}`,
    `- 早期融资：${snapshot.earlyStageCount || 0}`,
    `- 热点行业：${(snapshot.topIndustries || []).map((item) => `${item.name}(${item.count})`).join("、") || "未分类"}`,
    `- 活跃机构：${(snapshot.topInvestors || []).map((item) => `${item.name}(${item.count})`).join("、") || "暂无"}`,
    `- 轮次分布：${Object.entries(snapshot.roundDistribution || {}).map(([name, count]) => `${name}:${count}`).join("、") || "暂无"}`,
    `- 快照摘要：${snapshot.summary || "待分析"}`
  ].join("\n");
}

function formatFinancingGrowthForPrompt(growth = {}) {
  const buckets = Array.isArray(growth?.buckets) ? growth.buckets.slice(-12) : [];
  if (!buckets.length) return "";
  return [
    `- 历史窗口：${growth.from || buckets[0]?.from || ""} 至 ${growth.to || buckets.at(-1)?.to || ""}，共 ${buckets.length} 周`,
    "- 各周数据：",
    ...buckets.map((bucket) => [
      bucket.from || bucket.key || "未知周",
      `事件 ${Number(bucket.eventCount || 0)} 起`,
      `金额披露 ${Number(bucket.disclosedCount || 0)} 起`,
      `披露率 ${formatPercentage(bucket.disclosureRate)}`,
      `披露金额 ${formatCnyAmount(bucket.totalDisclosedAmountCny)}`
    ].join("；")),
    ...(growth.warnings || []).map((warning) => `- 数据警告：${warning}`)
  ].join("\n");
}

function formatPriorWeekContextForPrompt(context = {}) {
  if (!context?.available) return `上一期同类周报不可用：${context?.warning || "首次建立判断基线"}`;
  return [
    `- 上一期：${context.from || ""} 至 ${context.to || ""}（${context.digestId || "未记录 ID"}）`,
    "- 上一期结构化投资主题：",
    JSON.stringify(Array.isArray(context.themes) ? context.themes : []),
    "- 近四周与近十二周结构化主题历史：",
    JSON.stringify(summarizePriorThemeHistory(context.history)),
    "- 上一期最终报告中的投资判断摘录：",
    context.reportExcerpt || "未保留可用摘录"
  ].join("\n");
}

function summarizePriorThemeHistory(history = []) {
  const values = Array.isArray(history) ? history : [];
  return {
    fourWeeks: values.slice(0, 4),
    twelveWeeks: values.slice(0, 12)
  };
}

function formatSignalAlertsForPrompt(alerts = []) {
  return (Array.isArray(alerts) ? alerts : []).map((alert, index) => [
    `## 信号 ${index + 1}: ${alert.title || "未命名信号"}`,
    `- 类型：${alert.type || "unknown"}`,
    `- 强度：${alert.level || "medium"}`,
    `- 说明：${alert.detail || "待分析"}`
  ].join("\n")).join("\n\n");
}

function formatPromptCompanies(companies = []) {
  const values = (Array.isArray(companies) ? companies : [])
    .slice(0, 6)
    .map((company) => [
      company.companyName,
      company.region,
      company.financingRound,
      company.financingAmount
    ].filter(Boolean).join("/"))
    .filter(Boolean);
  return values.length ? values.join("；") : "待核验";
}

function formatEventForPrompt(event = {}, index = 0) {
  const normalizedAmount = parseFinancingAmountCny(event.financingAmount);
  const sourceTitles = formatSourceTitleList(event.sourceTitles);
  const sourceUrls = formatPublicSourceUrlList(event.sourceUrls);
  return [
    `## 事件 ${index + 1}: ${event.displayName || event.companyName || "未命名公司"}`,
    `- 输入排名：${index + 1}`,
    `- 事件ID：${event.id || event.radarCandidateId || event.entryId || "未披露"}`,
    `- 地区：${event.region === "OVERSEAS" ? "海外" : "中国"}`,
    `- 行业：${event.industry || "未分类"}`,
    `- 融资日期：${event.financingDate || "未披露"}`,
    `- 融资轮次：${event.financingRound || "未披露"}`,
    `- 融资金额：${event.financingAmount || "未披露"}`,
    `- 标准化排序金额（人民币）：${formatCnyAmount(normalizedAmount)}`,
    `- 融资估值：${event.financingValuation || event.valuation || "未披露"}`,
    `- 投资方：${event.investors?.length ? event.investors.join("、") : "未披露"}`,
    `- 公司简介：${event.summary || "待核验"}`,
    `- 业务线索：${event.business || "未披露"}`,
    `- 证据等级：${event.evidenceLevel || "未标注"}`,
    `- 当前状态：${event.status || "未标注"}`,
    `- 质量分：${event.qualityScore === null || event.qualityScore === undefined ? "未标注" : event.qualityScore}`,
    `- 来源标题：${sourceTitles || "未披露"}`,
    `- 来源URL：${sourceUrls || "待核验"}`
  ].join("\n");
}

function formatSourceTitleList(values = []) {
  return formatStringList((Array.isArray(values) ? values : [values]).map(cleanInternalSourceReferences));
}

function formatPublicSourceUrlList(values = []) {
  const urls = (Array.isArray(values) ? values : [values])
    .flatMap((item) => String(item || "").match(/https?:\/\/[^\s、,，;；]+/gi) || [])
    .map((item) => item.trim())
    .filter(Boolean);
  return formatStringList(urls, " ; ");
}

function formatStringList(values = [], separator = "、") {
  return (Array.isArray(values) ? values : [values])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 8)
    .join(separator);
}

function cleanInternalSourceReferences(value = "") {
  return String(value || "")
    .replace(/\bweekly_event_radar_entry_[^\s、,，;；)）\]}】]+/giu, "")
    .replace(/\bus-company-radar:\/\/[^\s、,，;；)）\]}】]+/giu, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([、,，;；])/gu, "$1")
    .replace(/([、,，;；])\s+/gu, "$1")
    .replace(/^[、,，;；\s]+|[、,，;；\s]+$/gu, "")
    .trim();
}


function formatCnyAmount(value = 0) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "未披露";
  if (amount >= 100_000_000) return `约${trimNumber(amount / 100_000_000)}亿元`;
  if (amount >= 10_000) return `约${trimNumber(amount / 10_000)}万元`;
  return `约${Math.round(amount)}元`;
}

function trimNumber(value = 0) {
  return Number(value).toFixed(2).replace(/\.?0+$/u, "");
}

function formatPercentage(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "未知";
  return `${trimNumber(number * 100)}%`;
}

module.exports = {
  formatEarlyStageThemesForPrompt,
  formatEventForPrompt,
  formatEventGroupForPrompt,
  formatFinancingGrowthForPrompt,
  formatInvestorActivityForPrompt,
  formatIndustryResearchContextForPrompt,
  formatInvestmentThemesForPrompt,
  formatPriorWeekContextForPrompt,
  formatSignalAlertsForPrompt,
  formatThematicSectionsForPrompt,
  formatTrendSnapshotForPrompt
};
