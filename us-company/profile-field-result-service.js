"use strict";

const { normalizeCompactMarkdownTables } = require("./text/markdown-table-normalizer.js");
const {
  FINANCIAL_SECTION,
  buildFinancialSectionData,
  financialDataToMarkdownText
} = require("../shared-company/company-financial-data-service.js");
const {
  FINANCING_SECTIONS,
  buildFinancingSectionData,
  financingDataToMarkdownText
} = require("../shared-company/company-financing-data-service.js");
const {
  normalizeInvestmentAnalysisField
} = require("../shared-company/research/investment-analysis-language-normalizer.js");

function applyCompanyFieldResult({ field, result, fallback, sections, formattedSections, currentSummary }) {
  const financialData = field.name === FINANCIAL_SECTION
    ? buildFinancialSectionData(result.text || "", result.formatted || result.formattedSections?.[FINANCIAL_SECTION])
    : null;
  const financingData = FINANCING_SECTIONS.has(field.name)
    ? buildFinancingSectionData(result.text || "", result.formatted || result.formattedSections?.[field.name], { section: field.name })
    : null;
  const structuredText = financialData
    ? financialDataToMarkdownText(financialData)
    : (financingData ? financingDataToMarkdownText(financingData, { section: field.name }) : "");
  const normalizedValue = normalizeInvestmentAnalysisField(field.name, structuredText || result.text || "");
  const value = field.kind === "summary"
    ? normalizeGeneratedSummaryText(normalizedValue)
    : normalizeFieldText(normalizedValue);
  const existingValue = field.kind === "section" ? fallback.sections?.[field.name] : "";
  const preservedExisting = shouldPreserveExistingField(field.name, existingValue, value);
  const finalValue = preservedExisting ? existingValue : value;
  let summary = currentSummary;
  if (field.kind === "summary") {
    summary = finalValue || fallback.summary || "";
  } else if (finalValue) {
    sections[field.name] = finalValue;
  }
  if (field.name === FINANCIAL_SECTION && finalValue === value && financialData) {
    formattedSections[FINANCIAL_SECTION] = financialData;
  }
  if (FINANCING_SECTIONS.has(field.name) && finalValue === value && financingData) {
    formattedSections[field.name] = financingData;
  }
  return { summary, finalValue, value, existingValue, preservedExisting };
}

function normalizeGeneratedSummaryText(value) {
  const text = normalizeFieldText(value)
    .replace(/(?:^|\s)来源(?:地址)?[:：]\s*(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\/\S+/gi, " ")
    .replace(/(?:^|\s)来源[^。！？!?\n]{0,80}(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\/\S+/gi, " ")
    .replace(/(?:^|\s)(?:来源|来源地址|文件|文件名)[:：]\s*[^。！？!?\n]{0,120}(?:\.pdf|\.docx?|\.pptx?|\.xlsx?|\.md|\.txt)\b[^。！？!?\n]*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || /^(?:来源|来源地址|文件|文件名)[:：]/.test(text)) return "";
  if (/(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\//i.test(text)) return "";
  return text;
}

function normalizeFieldText(value) {
  return normalizeCompactMarkdownTables(String(value || "")
    .replace(/\r/g, "")
    .replace(/^[^\S\n]*\|.+\|[^\S\n]*$/gm, (line) => line.trim()))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function shouldPreserveExistingField(fieldName, existing, next) {
  if (fieldName !== "财务与经营数据") return false;
  const oldText = String(existing || "").trim();
  const newText = String(next || "").trim();
  if (!oldText || !newText) return false;
  const oldHasRevenueTable = hasStandardMarkdownTable(oldText) && /(收入|营收|总收入|收益|ARR|年度经常性收入)/.test(oldText);
  if (!oldHasRevenueTable) return false;
  const newHasRevenue = /(收入|营收|总收入|收益|ARR|年度经常性收入)/.test(newText);
  const newHasTable = hasStandardMarkdownTable(newText);
  return !newHasRevenue || !newHasTable;
}

function hasStandardMarkdownTable(text) {
  return /\n\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*(?:\n|$)/.test(`\n${String(text || "")}`);
}

module.exports = {
  applyCompanyFieldResult,
  normalizeFieldText,
  normalizeGeneratedSummaryText,
  shouldPreserveExistingField
};
