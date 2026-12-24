const { INDUSTRY_RESEARCH_TEMPLATES } = require("../../report/industry-research-service.js");

function searchIndustryReports(state, query) {
  const normalizedQuery = normalizeReportSearchText(query);
  if (!normalizedQuery) return [];
  const terms = splitReportSearchTerms(normalizedQuery);
  return (state?.entries || [])
    .filter(isPublishedIndustryReport)
    .map((entry) => ({ entry, score: scoreIndustryReport(entry, normalizedQuery, terms) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || String(b.entry.updatedAt || b.entry.ingestedAt || "").localeCompare(String(a.entry.updatedAt || a.entry.ingestedAt || "")))
    .map((item) => item.entry);
}

function isPublishedIndustryReport(entry = {}) {
  return entry?.type === "行业" && (!entry.status || entry.status === "已发布");
}

function scoreIndustryReport(entry = {}, normalizedQuery = "", terms = []) {
  const title = normalizeReportSearchText(entry.title);
  const summary = normalizeReportSearchText(entry.summary);
  const tags = normalizeReportSearchText(Array.isArray(entry.tags) ? entry.tags.join(" ") : entry.tags);
  const sections = normalizeReportSearchText(Object.values(entry.sections || {}).join(" "));
  const intro = normalizeReportSearchText(entry.companyIntro).slice(0, 4000);
  let score = 0;
  if (title === normalizedQuery) score += 120;
  if (title.includes(normalizedQuery) || normalizedQuery.includes(title)) score += 90;
  if (summary.includes(normalizedQuery)) score += 45;
  if (tags.includes(normalizedQuery)) score += 35;
  if (sections.includes(normalizedQuery)) score += 25;
  if (intro.includes(normalizedQuery)) score += 20;
  for (const term of terms) {
    if (term.length < 2) continue;
    if (title.includes(term)) score += 30;
    if (summary.includes(term)) score += 14;
    if (tags.includes(term)) score += 10;
    if (sections.includes(term)) score += 6;
    if (intro.includes(term)) score += 4;
  }
  return score;
}

function splitReportSearchTerms(value) {
  return normalizeReportSearchText(value)
    .split(/[\s,，、/|]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeReportSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[《》「」『』（）()【】\[\]“”"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatIndustryReportSearchReply(query, reports = []) {
  const lines = [
    `找到 ${reports.length} 个与「${query}」相关的行业 report：`,
    ""
  ];
  reports.forEach((entry, index) => {
    lines.push(`R${index + 1}. ${entry.title || "未命名 report"}`);
    const summary = String(entry.summary || "").replace(/\s+/g, " ").trim();
    if (summary) lines.push(`摘要：${summary.slice(0, 120)}${summary.length > 120 ? "..." : ""}`);
  });
  lines.push("");
  lines.push("发送 /rep 编号 获取 PDF 并切换到该 report 问答，例如 /rep 1。");
  return lines.join("\n");
}

function reportTemplateOptions() {
  return Object.values(INDUSTRY_RESEARCH_TEMPLATES).map((template, index) => ({
    no: index + 1,
    key: template.key,
    label: template.label
  }));
}

function getReportTemplateByKey(key) {
  return INDUSTRY_RESEARCH_TEMPLATES[String(key || "").trim()] || INDUSTRY_RESEARCH_TEMPLATES.industry_overview;
}

function parseReportTemplateSelection(text) {
  const value = String(text || "").trim();
  if (!value) return null;
  const normalized = normalizeReportSearchText(value);
  const options = reportTemplateOptions();
  const numberMatch = normalized.match(/^([1-9]\d{0,2})$/);
  if (numberMatch) return options[Number(numberMatch[1]) - 1] || null;
  return options.find((option) => {
    const key = normalizeReportSearchText(option.key);
    const label = normalizeReportSearchText(option.label);
    return normalized === key || normalized === label || normalized.includes(label);
  }) || null;
}

function formatReportTypePrompt(title) {
  return [
    `收到，将创建「${title}」report。请选择报告类型：`,
    "",
    ...reportTemplateOptions().map((option) => `${option.no}. ${option.label}（${option.key}）`),
    "",
    "回复编号或类型名称，例如 1、行业概览、technical。"
  ].join("\n");
}

module.exports = {
  formatIndustryReportSearchReply,
  formatReportTypePrompt,
  getReportTemplateByKey,
  isPublishedIndustryReport,
  normalizeReportSearchText,
  parseReportTemplateSelection,
  searchIndustryReports
};
