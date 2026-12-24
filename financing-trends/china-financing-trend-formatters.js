"use strict";

const {
  normalizeFinancingIndustry: normalizeIndustry
} = require("../shared-company/financing-industry-normalizer.js");

function formatMonthlyStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无月度样本。";
  return items.map((item) => [
    `- ${item.month}: ${item.count} 起，披露金额 ${item.disclosedCount} 起，合计 ${formatCnyAmount(item.totalCny)}`,
    `  - 高频行业：${item.topIndustries.map((row) => `${row.name}(${row.count})`).join("、") || "未分类"}`,
    `  - 大额样本：${item.topCompanies.map((event) => `${event.companyName} ${event.financingAmount || "未披露"}`).join("；") || "无"}`
  ].join("\n")).join("\n");
}

function formatIndustryStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无行业样本。";
  return items.map((item, index) => [
    `${index + 1}. ${item.industry}: ${item.count} 起，披露金额 ${item.disclosedCount} 起，合计 ${formatCnyAmount(item.totalCny)}`,
    `   代表公司：${item.topCompanies.map((event) => `${event.companyName}(${event.financingAmount || "未披露"})`).join("、") || "无"}`
  ].join("\n")).join("\n");
}

function formatRoundStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无轮次样本。";
  return items.map((item) => [
    `- ${item.roundGroup}: ${item.count} 起，披露金额 ${item.disclosedCount} 起，合计 ${formatCnyAmount(item.totalCny)}`,
    `  - 代表公司：${item.topCompanies.map((event) => `${event.companyName}(${event.financingRound || "未披露"}，${event.financingAmount || "未披露"})`).join("、") || "无"}`
  ].join("\n")).join("\n");
}

function formatAmountBandStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无金额区间统计。";
  return items.map((item) => [
    `- ${item.label}: ${item.count} 起，合计 ${formatCnyAmount(item.totalCny)}`,
    `  - 代表公司：${formatCompactCompanies(item.topCompanies)}`
  ].join("\n")).join("\n");
}

function formatCapitalConcentration(value = {}) {
  return [
    `- Top 5 披露金额：${formatCnyAmount(value.top5AmountCny)}，占全部披露金额 ${formatPercent(value.top5Share)}`,
    `- Top 10 披露金额：${formatCnyAmount(value.top10AmountCny)}，占全部披露金额 ${formatPercent(value.top10Share)}`
  ].join("\n");
}

function formatInvestorStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无可核验投资机构统计。";
  return items.map((item, index) => [
    `${index + 1}. ${item.investor}: 参与 ${item.eventCount} 起，其中 ${item.disclosedCount} 起披露或可估算金额`,
    `   涉及公司：${formatCompactCompanies(item.companies)}`
  ].join("\n")).join("\n");
}

function formatIndustryRoundMatrix(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无行业与轮次交叉统计。";
  return items.map((item) => `- ${item.industry}: ${item.count} 起；${item.rounds.map((row) => `${row.name} ${row.count} 起`).join("、") || "轮次未披露"}`).join("\n");
}

function formatRegionStats(items = []) {
  if (!Array.isArray(items) || !items.length) return "暂无地区统计。";
  return items.map((item) => [
    `- ${item.label}: ${item.count} 起，${item.disclosedCount} 起披露或可估算金额，合计 ${formatCnyAmount(item.totalCny)}`,
    `  - 高频行业：${item.topIndustries.map((row) => `${row.name}(${row.count})`).join("、") || "未分类"}`,
    `  - 代表公司：${formatCompactCompanies(item.topCompanies)}`
  ].join("\n")).join("\n");
}

function formatEventList(events = []) {
  if (!Array.isArray(events) || !events.length) return "暂无样本。";
  return events.map((event, index) => [
    `### ${index + 1}. ${event.displayName || event.companyName || "未命名公司"}`,
    `- 日期：${event.financingDate || "未披露"}`,
    `- 行业：${normalizeIndustry(event.industry || event.tags?.[0] || "未分类")}`,
    `- 轮次：${event.financingRound || "未披露"}`,
    `- 金额：${event.financingAmount || "未披露"}；标准化金额：${formatCnyAmount(event.normalizedAmountCny)}`,
    `- 投资方：${event.investors?.length ? event.investors.join("、") : "未披露"}`,
    `- 简介：${event.summary || event.business || "待核验"}`,
    `- 来源：${formatPublicSourceUrls(event.sourceUrls)}`
  ].join("\n")).join("\n\n");
}

function formatCompactEventList(events = []) {
  if (!Array.isArray(events) || !events.length) return "暂无样本。";
  return events.map((event, index) => [
    `${index + 1}. ${event.companyName || event.displayName || "未命名公司"}`,
    event.financingDate || "未披露日期",
    normalizeIndustry(event.industry || event.tags?.[0] || "未分类"),
    event.financingRound || "未披露轮次",
    event.financingAmount || "未披露金额",
    `标准化=${formatCnyAmount(event.normalizedAmountCny)}`,
    publicSourceUrls(event.sourceUrls)[0] || "待核验"
  ].join(" | ")).join("\n");
}

function formatPublicSourceUrls(values = []) {
  const urls = publicSourceUrls(values);
  return urls.length ? urls.join(" ; ") : "待核验";
}

function publicSourceUrls(values = []) {
  return (Array.isArray(values) ? values : [values])
    .flatMap((item) => String(item || "").match(/https?:\/\/[^\s、,，;；]+/gi) || [])
    .map((item) => item.trim())
    .filter(Boolean);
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

function formatPercent(value = 0) {
  const ratio = Number(value);
  return Number.isFinite(ratio) ? `${trimNumber(ratio * 100)}%` : "0%";
}

function formatCompactCompanies(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((event) => `${event.companyName || "未命名公司"}(${event.financingAmount || "未披露"})`)
    .join("、") || "无";
}

module.exports = {
  formatAmountBandStats,
  formatCapitalConcentration,
  formatCnyAmount,
  formatCompactEventList,
  formatEventList,
  formatIndustryStats,
  formatIndustryRoundMatrix,
  formatInvestorStats,
  formatMonthlyStats,
  formatRegionStats,
  formatRoundStats
};
