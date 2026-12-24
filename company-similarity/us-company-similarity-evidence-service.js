"use strict";

function buildUsCompanySimilarityEvidence({
  target = {},
  candidate = {},
  targetSources = [],
  candidateSources = [],
  reasons = []
} = {}) {
  const dimensions = new Set((reasons || []).map((reason) => reason?.dimension).filter(Boolean));
  const targetRefs = selectEvidenceSources(target, targetSources, dimensions)
    .map((source) => referenceFromSource(source, target, "target"));
  const candidateRefs = selectEvidenceSources(candidate, candidateSources, dimensions)
    .map((source) => referenceFromSource(source, candidate, "candidate"));
  const references = dedupeReferences([...targetRefs, ...candidateRefs]);
  return {
    verified: targetRefs.length > 0 && candidateRefs.length > 0,
    referenceIds: references.map((reference) => reference.id),
    references
  };
}

function selectEvidenceSources(company = {}, sources = [], dimensions = new Set()) {
  const sourceList = (Array.isArray(sources) ? sources : []).filter(hasOpenableSource);
  const preferredUrls = new Set([
    ...(Array.isArray(company.sourceEvidence) ? company.sourceEvidence : []),
    ...(Array.isArray(company.fieldConfidence) ? company.fieldConfidence : [])
  ].filter((item) => fieldSupportsDimensions(item?.field, dimensions))
    .map((item) => String(item?.sourceUrl || item?.url || "").trim())
    .filter(Boolean));
  const preferred = sourceList.filter((source) => preferredUrls.has(sourceUrl(source)));
  return (preferred.length ? preferred : sourceList).slice(0, 2);
}

function fieldSupportsDimensions(field = "", dimensions = new Set()) {
  const value = String(field || "").toLowerCase();
  if (!value) return false;
  if (dimensions.has("competition") && /compet|竞争/.test(value)) return true;
  if (dimensions.has("industry") && /industry|category|market|行业|领域/.test(value)) return true;
  if (dimensions.has("product") && /product|business|service|产品|业务|服务/.test(value)) return true;
  if (dimensions.has("businessModel") && /businessmodel|revenue|商业模式|收入/.test(value)) return true;
  return false;
}

function referenceFromSource(source = {}, company = {}, role = "") {
  const url = sourceUrl(source);
  return {
    id: String(source.id || `${company.id}:${url}`),
    companyId: String(company.id || ""),
    companyTitle: String(company.title || company.nameEn || company.companyName || ""),
    role,
    title: String(source.title || source.sourceTitle || url),
    url,
    sourceType: String(source.sourceType || source.source_type || source.type || "")
  };
}

function dedupeReferences(references = []) {
  const seen = new Set();
  return references.filter((reference) => {
    const key = `${reference.companyId}|${reference.url}`;
    if (!reference.url || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sourceUrl(source = {}) {
  return String(source.url || source.sourceUrl || source.path || "").trim();
}

function hasOpenableSource(source = {}) {
  return /^https?:\/\//i.test(sourceUrl(source));
}

module.exports = {
  buildUsCompanySimilarityEvidence,
  fieldSupportsDimensions,
  selectEvidenceSources
};
