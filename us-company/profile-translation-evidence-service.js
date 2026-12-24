"use strict";

const {
  collectCompanyFields
} = require("../shared-company/company-evidence-service.js");
const {
  PRIMARY_SOURCE_TRUSTS,
  classifyCompanyEvidenceSource,
  isStrongCompanyEvidenceTrust
} = require("../shared-company/evidence/company-evidence-source-trust.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

function buildUsCompanyTranslationFieldEvidence(company = {}, sources = [], existingFieldEvidence = []) {
  const citations = validFieldCitations(company.translationProvenance?.citations);
  if (!citations.length) return [];
  const fields = collectCompanyFields({ ...company, type: "公司" });
  const citationsByField = groupCitationsByField(citations);
  const rows = [];
  for (const [fieldName, fieldCitations] of citationsByField) {
    const targetFields = resolveEvidenceTargets(fieldName, fields, existingFieldEvidence);
    for (const target of targetFields) {
      const evidenceSources = buildCitationSources(fieldCitations, sources, target.valuePreview || target.value || "");
      if (!evidenceSources.length) continue;
      const status = classifyCitationEvidenceStatus(evidenceSources);
      rows.push({
        fieldKey: target.fieldKey || target.key || fieldName,
        fieldLabel: target.fieldLabel || target.label || fieldName,
        valuePreview: target.valuePreview || previewText(target.value),
        status,
        confidence: status === "verified" ? 0.88 : 0.58,
        reasons: [status === "verified" ? "原始来源引用支撑" : "单个原始来源引用支撑"],
        sources: evidenceSources,
        conflicts: []
      });
    }
  }
  return rows;
}

function validFieldCitations(citations = []) {
  return (Array.isArray(citations) ? citations : []).filter((citation) => (
    String(citation?.fieldName || "").trim()
    && String(citation?.citation || "").trim()
    && (citation?.sourceId || citation?.sourceUrl || citation?.originalUrl || citation?.originalSource?.url)
  ));
}

function groupCitationsByField(citations = []) {
  const grouped = new Map();
  for (const citation of citations) {
    const fieldName = normalizeFieldName(citation.fieldName);
    if (!fieldName) continue;
    if (!grouped.has(fieldName)) grouped.set(fieldName, []);
    grouped.get(fieldName).push(citation);
  }
  return grouped;
}

function resolveEvidenceTargets(fieldName, fields = [], existing = []) {
  const saved = existing.filter((item) => normalizeFieldName(item?.fieldLabel || item?.fieldKey) === fieldName);
  if (saved.length) return saved;
  const generated = fields.filter((item) => normalizeFieldName(item.label || item.key) === fieldName);
  if (generated.length) return generated;
  return [];
}

function buildCitationSources(citations = [], sources = [], claim = "") {
  const rows = [];
  const seen = new Set();
  for (const citation of citations) {
    const url = String(citation.sourceUrl || citation.originalUrl || citation.originalSource?.url || "").trim();
    const source = findSource(sources, citation.sourceId, url);
    const sourceId = String(citation.sourceId || source?.id || source?.sourceId || "");
    const sourceUrl = url || String(source?.url || source?.sourceUrl || source?.sourcePath || "");
    const key = `${sourceId}|${sourceUrlComparisonKey(sourceUrl)}`;
    if ((!sourceId && !sourceUrl) || seen.has(key)) continue;
    seen.add(key);
    const sourceTitle = String(citation.sourceTitle || source?.title || source?.sourceTitle || sourceUrl || "原始来源");
    const originalExcerpt = String(citation.originalExcerpt || source?.originalExcerpt || source?.text || source?.rawText || source?.excerpt || "").trim().slice(0, 1200);
    const sourceTrust = classifyTranslationSourceTrust(source, {
      id: sourceId,
      title: sourceTitle,
      url: sourceUrl
    });
    rows.push({
      sourceId,
      sourceTitle,
      sourcePath: sourceUrl,
      url: sourceUrl,
      sourceTrust,
      quote: originalExcerpt,
      originalExcerpt,
      claim: previewText(claim),
      citation: citation.citation,
      translatedFrom: sourceUrl
    });
  }
  return rows;
}

function classifyTranslationSourceTrust(source = {}, identity = {}) {
  const sourceType = String(source?.sourceType || source?.type || "").toLowerCase();
  if (/official|company_website|company_site/.test(sourceType)) return "official_page";
  return classifyCompanyEvidenceSource({ ...source, ...identity });
}

function findSource(sources = [], sourceId = "", url = "") {
  const normalizedUrl = sourceUrlComparisonKey(url);
  return sources.find((source) => sourceId && String(source?.id || source?.sourceId || "") === String(sourceId))
    || sources.find((source) => normalizedUrl && sourceUrlComparisonKey(source?.url || source?.sourceUrl || source?.sourcePath || "") === normalizedUrl)
    || null;
}

function classifyCitationEvidenceStatus(evidenceSources = []) {
  if (evidenceSources.some((source) => PRIMARY_SOURCE_TRUSTS.has(source.sourceTrust))) return "verified";
  const strongSources = evidenceSources.filter((source) => isStrongCompanyEvidenceTrust(source.sourceTrust));
  if (strongSources.length >= 2) return "verified";
  return "single";
}

function normalizeFieldName(value = "") {
  const name = String(value).trim().replace(/^sections\./, "");
  return name === "summary" ? "摘要" : name;
}

function previewText(value = "", maxLength = 180) {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

module.exports = {
  buildUsCompanyTranslationFieldEvidence,
  classifyCitationEvidenceStatus,
  validFieldCitations
};
