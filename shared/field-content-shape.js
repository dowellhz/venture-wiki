"use strict";

const { COMPANY_DETAIL_CORE_SECTIONS } = require("./company-detail-section-order.js");
const { stripSourceCitations } = require("../text/citation-utils.js");

const COMPANY_SECTION_NAMES = Array.from(new Set([
  "摘要",
  ...COMPANY_DETAIL_CORE_SECTIONS,
  "行业地位",
  "竞争对手",
  "近期动态"
]));

function hasMarkdownTable(value) {
  const lines = String(value || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (lines.some((line, index) => isTableLine(line) && isSeparatorLine(lines[index + 1] || ""))) return true;
  return lines.filter(isTableLine).length >= 2;
}

function hasFinancialSignal(value) {
  return /营收|收入|净利润|利润|毛利|现金流|ARR|GMV|订单|客户数|同比|增长|万元|亿元|人民币|美元|%/.test(String(value || ""));
}

function hasCrossSectionHeadingDump(field, value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const names = COMPANY_SECTION_NAMES
    .filter((name) => name !== field)
    .map(escapeRegExp)
    .join("|");
  const headingPattern = new RegExp(`(?:^|\\s)(?:#{1,3}\\s*)?(?:${names})(?:\\s*#{1,3}|\\s*[：:]|\\s*$)`, "g");
  const matches = text.match(headingPattern) || [];
  if ((text.includes("##") || text.includes("###")) && matches.length >= 1) return true;
  if (matches.length >= 2 && text.length > 80) return true;
  const plainHeadingPattern = new RegExp(
    `(?:^|\\s\\d{1,2}[.、]\\s*)(?:${names})(?:\\s*[：:]|\\s+(?=[\\u4e00-\\u9fffA-Za-z0-9]))`,
    "g"
  );
  return plainHeadingPattern.test(text);
}

function isTableLine(line) {
  const text = String(line || "").trim();
  return /^[|｜].+[|｜]$/.test(text) && text.split(/[|｜]/).length >= 4;
}

function isSeparatorLine(line) {
  return /^[|｜]\s*:?-{3,}:?\s*(?:[|｜]\s*:?-{3,}:?\s*)+[|｜]?$/.test(String(line || "").trim());
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  hasCrossSectionHeadingDump,
  hasFinancialSignal,
  hasMarkdownTable
};
