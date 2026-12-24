"use strict";

const INVESTMENT_ANALYSIS_SECTIONS = new Set(["竞争格局与差异化", "技术与产品壁垒"]);

const SOURCE_NEUTRAL_REPLACEMENTS = Object.freeze([
  [/公司自述性证据/g, "公开来源中的单方信息"],
  [/企业自述性证据/g, "公开来源中的单方信息"],
  [/官网自述/g, "官网公开信息"],
  [/官方自述/g, "官方公开信息"],
  [/公司自述/g, "公开来源中的单方信息"],
  [/企业自述/g, "公开来源中的单方信息"],
  [/自述性证据/g, "单一公开来源信息"],
  [/自述/g, "公开表述"]
]);

function normalizeInvestmentAnalysisLanguage(value = "") {
  let text = String(value || "");
  for (const [pattern, replacement] of SOURCE_NEUTRAL_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

function normalizeInvestmentAnalysisField(fieldName = "", value = "") {
  return INVESTMENT_ANALYSIS_SECTIONS.has(String(fieldName || "").trim())
    ? normalizeInvestmentAnalysisLanguage(value)
    : String(value || "");
}

function containsInvestmentAnalysisSelfNarration(value = "") {
  return /公司自述|企业自述|官网自述|官方自述|自述性证据/.test(String(value || ""));
}

module.exports = {
  INVESTMENT_ANALYSIS_SECTIONS,
  containsInvestmentAnalysisSelfNarration,
  normalizeInvestmentAnalysisField,
  normalizeInvestmentAnalysisLanguage
};
