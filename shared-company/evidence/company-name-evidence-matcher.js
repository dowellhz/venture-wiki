"use strict";

const { normalizeCompactCompanyName } = require("../../shared/company-name-normalizer.js");
const { normalizeWhitespace } = require("./company-evidence-field-collector.js");

function findCompanyNameEvidence(field = {}, sourceTexts = [], { quoteMaxLength = 240 } = {}) {
  const names = Array.from(new Set([
    field.value,
    ...(Array.isArray(field.evidenceNames) ? field.evidenceNames : [])
  ].map(normalizeEvidenceName).filter(isUsableEvidenceName)));
  if (!names.length) return [];

  return sourceTexts.flatMap((source) => {
    const quote = findCompanyNameQuote(source, names, quoteMaxLength);
    if (!quote) return [];
    return [{
      sourceId: source.sourceId || "",
      sourceTitle: source.sourceTitle || "",
      sourcePath: source.sourcePath || "",
      sourceTrust: source.sourceTrust,
      quote,
      claim: String(field.value || "").trim(),
      url: source.url || ""
    }];
  });
}

function findCompanyNameQuote(source = {}, names = [], quoteMaxLength = 240) {
  const segments = normalizeWhitespace(source.text || "")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const matched = segments.find((segment) => textContainsCompanyName(segment, names));
  if (matched) return trimQuote(matched, quoteMaxLength);
  const title = String(source.sourceTitle || "").trim();
  return textContainsCompanyName(title, names) ? trimQuote(title, quoteMaxLength) : "";
}

function textContainsCompanyName(text, names = []) {
  const normalizedText = normalizeCompactCompanyName(text);
  return Boolean(normalizedText) && names.some((name) => normalizedText.includes(name));
}

function normalizeEvidenceName(value) {
  return normalizeCompactCompanyName(String(value || "").normalize("NFKC"));
}

function isUsableEvidenceName(value) {
  if (!value) return false;
  if (/^[\u4e00-\u9fa5]+$/.test(value)) return value.length >= 2;
  return value.length >= 3;
}

function trimQuote(value, maxLength) {
  const text = normalizeWhitespace(value);
  return text.length > maxLength ? `${text.slice(0, Math.max(1, maxLength - 1))}…` : text;
}

module.exports = {
  findCompanyNameEvidence,
  normalizeEvidenceName,
  textContainsCompanyName
};
