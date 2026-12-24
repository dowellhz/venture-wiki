"use strict";

const { normalizeCompactMarkdownTables } = require("../../text/public.js");
const {
  FINANCIAL_SECTION,
  buildFinancialSectionData,
  financialDataToMarkdownText
} = require("../formatting/company-financial-data-service.js");
const {
  FINANCING_SECTIONS,
  buildFinancingSectionData,
  financingDataToMarkdownText
} = require("../formatting/company-financing-data-service.js");
const {
  normalizeInvestmentAnalysisField
} = require("../../shared-company/research/investment-analysis-language-normalizer.js");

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
  const value = normalizeGeneratedCompanyFieldText(field, structuredText || result.text || "");
  const existingValue = field.kind === "section" ? fallback.sections?.[field.name] : "";
  const preservedExisting = shouldPreserveExistingField(field.name, existingValue, value);
  const finalValue = preservedExisting ? existingValue : value;
  const clearedExisting = Boolean(existingValue)
    && !finalValue
    && (
      result.fieldValidation?.action === "clear"
      || field.name === FINANCIAL_SECTION
    );
  let summary = currentSummary;
  if (field.kind === "summary") {
    summary = finalValue || fallback.summary || "";
  } else if (finalValue) {
    sections[field.name] = finalValue;
  } else if (clearedExisting) {
    sections[field.name] = "";
    if (field.name === FINANCIAL_SECTION || FINANCING_SECTIONS.has(field.name)) {
      formattedSections[field.name] = null;
    }
  }
  if (field.name === FINANCIAL_SECTION && finalValue === value && financialData) {
    formattedSections[FINANCIAL_SECTION] = financialData;
  }
  if (FINANCING_SECTIONS.has(field.name) && finalValue === value && financingData) {
    formattedSections[field.name] = financingData;
  }
  return {
    summary,
    finalValue,
    value,
    existingValue,
    preservedExisting,
    clearedExisting,
    fieldValidation: result.fieldValidation || null,
    fieldRecovery: result.fieldRecovery || null
  };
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
  if (looksLikeRadarMaterialHeaderText(text)) return "";
  if (looksLikeTruncatedSearchSnippet(text)) return "";
  return text;
}

function normalizeGeneratedCompanyFieldText(field = {}, value = "") {
  const normalizedValue = normalizeInvestmentAnalysisField(field.name, value);
  const text = field.kind === "summary" ? normalizeGeneratedSummaryText(normalizedValue) : normalizeFieldText(normalizedValue);
  if (!text) return "";
  if (isNoEvidencePlaceholderText(text)) return "";
  if (field.name === "公司简介") return normalizeGeneratedCompanyIntroSectionText(text);
  if (field.name === "CEO" || field.name === "创始团队") {
    return isNoEvidencePlaceholderText(text) ? "" : text;
  }
  return text;
}

function normalizeGeneratedCompanyIntroSectionText(value = "") {
  const text = normalizeFieldText(value);
  if (!text) return "";
  if (looksLikeRadarMaterialHeaderText(text)) return "";
  if (looksLikeTruncatedSearchSnippet(text)) return "";
  return text;
}

function isNoEvidencePlaceholderText(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return true;
  const stripped = text
    .replace(/当前来源未找到与「[^」]+」相关的可确认信息[，,。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息，?需补充材料或人工核验[。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息[。.\s]*/g, " ")
    .replace(/(?:未披露|暂无(?:具体信息|相关信息|公开信息|信息)?|需补充材料或人工核验|需人工核验)[。.\s]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !stripped;
}

function looksLikeRadarMaterialHeaderText(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const labels = ["公司名称", "融资日期", "融资轮次", "融资金额", "投资方", "所属行业", "新闻摘要", "来源新闻正文"];
  const hitCount = labels.reduce((count, label) => count + (new RegExp(`${label}[:：]`).test(text) ? 1 : 0), 0);
  return hitCount >= 3;
}

function looksLikeTruncatedSearchSnippet(value = "") {
  const text = String(value || "").trim();
  if (!text) return false;
  if (!/(?:\.\.\.|…)$/.test(text)) return false;
  return text.length < 260 || looksLikeRadarMaterialHeaderText(text);
}

function classifyCompanyFieldResultStatus(applied = {}) {
  if (applied.preservedExisting) return "kept_existing";
  if (applied.fieldValidation?.action === "clear") return "cleared_invalid";
  if (String(applied.finalValue || "").trim()) return "done";
  return "failed_no_evidence";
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
  if (!oldText) return false;
  const oldHasRevenueTable = hasStandardMarkdownTable(oldText) && /(收入|营收|总收入|收益|ARR|年度经常性收入)/.test(oldText);
  if (!oldHasRevenueTable) return false;
  if (!newText) return true;
  const newHasRevenue = /(收入|营收|总收入|收益|ARR|年度经常性收入)/.test(newText);
  const newHasTable = hasStandardMarkdownTable(newText);
  return !newHasRevenue || !newHasTable;
}

function hasStandardMarkdownTable(text) {
  return /\n\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*(?:\n|$)/.test(`\n${String(text || "")}`);
}

module.exports = {
  applyCompanyFieldResult,
  classifyCompanyFieldResultStatus,
  normalizeFieldText,
  normalizeGeneratedCompanyFieldText,
  normalizeGeneratedSummaryText,
  shouldPreserveExistingField
};
