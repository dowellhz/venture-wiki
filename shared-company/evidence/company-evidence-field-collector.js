"use strict";

const { stripAnyCitations } = require("../../text/citation-utils.js");
const { extractEvidenceTokens } = require("../../quality/data-accuracy-audit-service.js");

const PENDING_PATTERN = /待核验|未公开|未披露|暂无|不详|无法确认|缺少来源|来源不足|未知|待补充|需补充材料|人工核验|当前来源未找到|无证据/;
const PERSON_FIELD_PATTERN = /^(CEO|首席执行官|创始人|董事长|总经理|团队)$/i;
const ROUND_PATTERN = /(?:Pre-[A-Z](?:\+{1,2})?轮|[A-F](?:\+{1,2})?轮|天使轮|种子(?:\+{1,2})?轮|战略融资|IPO)/gi;
const GARBLED_QUOTE_RE = /�{2,}|(?:[\u00c0-\u00ff]{8,})/;

function collectCompanyFields(entry = {}) {
  const fields = [
    { key: "summary", label: "摘要", value: entry.summary || "" },
    { key: "companyIntro", label: "公司介绍", value: entry.companyIntro || "" }
  ];
  const basicInfo = entry.companyIntroData?.basicInfo && typeof entry.companyIntroData.basicInfo === "object"
    ? entry.companyIntroData.basicInfo
    : {};
  for (const [label, value] of Object.entries({
    公司名称: basicInfo.companyName || basicInfo["公司名称"] || entry.title,
    CEO: basicInfo.ceo || basicInfo.CEO || entry.sections?.CEO,
    成立时间: basicInfo.foundedAt || basicInfo.foundedDate,
    总部地址: basicInfo.headquarters || basicInfo.location,
    所属行业: basicInfo.industry || entry.sections?.投资领域
  })) {
    if (hasFieldValue(value)) fields.push({
      key: `companyIntroData.basicInfo.${label}`,
      label,
      value,
      evidenceNames: label === "公司名称" ? collectCompanyEvidenceNames(entry, value) : undefined
    });
  }
  for (const [label, value] of Object.entries(entry.sections || {})) {
    if (hasFieldValue(value)) fields.push({ key: `sections.${label}`, label, value });
  }
  return dedupeBy(fields.filter((field) => hasFieldValue(field.value)), (field) => field.key);
}

function collectCompanyEvidenceNames(entry = {}, companyName = "") {
  const aliases = [entry.companyAliases, entry.aliases]
    .flatMap((value) => Array.isArray(value) ? value : String(value || "").split(/[,，、;；\n]+/));
  return Array.from(new Set([companyName, entry.title, ...aliases]
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

function buildFieldClaims(field = {}) {
  const value = normalizeWhitespace(stripAnyCitations(field.value || ""));
  if (!value) return [];
  const sentences = value
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => cleanClaimText(item))
    .filter((item) => isUsefulClaim(item));
  const materialTokens = extractMaterialTokens(field);
  const claims = [...sentences.slice(0, 6), ...materialTokens];
  if (!claims.length && value.length <= 140) claims.push(value);
  return Array.from(new Set(claims)).slice(0, 10);
}

function extractMaterialTokens(field = {}) {
  const value = String(field.value || "");
  const tokens = extractEvidenceTokens(value);
  const rounds = value.match(ROUND_PATTERN) || [];
  const people = PERSON_FIELD_PATTERN.test(field.label) ? extractPersonNames(value) : [];
  return Array.from(new Set([...tokens, ...rounds, ...people]))
    .map((token) => String(token || "").trim())
    .filter((token) => token.length >= 2)
    .slice(0, 10);
}

function cleanClaimText(text) {
  return normalizeWhitespace(String(text || "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*]\s*/, "")
    .replace(/^\d{1,2}\.\s*/, "")
    .replace(/^[^：:]{1,24}[：:]\s*/, ""));
}

function isUsefulClaim(text) {
  if (!text || PENDING_PATTERN.test(text)) return false;
  return normalizeForMatch(text).length >= 6;
}

function hasFieldValue(value) {
  return Boolean(normalizeWhitespace(value));
}

function extractPersonNames(value) {
  return Array.from(new Set(String(value || "").match(/[\u4e00-\u9fa5·]{2,8}|[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}/g) || []))
    .filter((name) => !/CEO|Chief|公司|成立|团队|博士|教授|University/i.test(name))
    .slice(0, 4);
}

function previewText(value, maxLength) {
  const text = normalizeWhitespace(value);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function normalizeForMatch(text) {
  return stripAnyCitations(text)
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9.%-]+/g, "")
    .toLowerCase()
    .trim();
}

function normalizeWhitespace(text) {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function isGarbledQuote(value = "") {
  return GARBLED_QUOTE_RE.test(normalizeWhitespace(value));
}

function dedupeBy(items = [], keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  PENDING_PATTERN,
  ROUND_PATTERN,
  buildFieldClaims,
  collectCompanyFields,
  dedupeBy,
  isGarbledQuote,
  normalizeForMatch,
  normalizeWhitespace,
  previewText
};
