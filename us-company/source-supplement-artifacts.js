"use strict";

const { sourceUrlComparisonKey: normalizeUrl } = require("../shared/source-url-identity.js");

function createSourceSupplementArtifacts({ classifyUsCompanySource, now = () => Date.now() } = {}) {
  function buildSource(companyId, page, index, createdAt) {
    const classification = classifyUsCompanySource(page);
    return {
      id: `${companyId}:manual_source_${now()}_${index + 1}`,
      companyId,
      title: page.title || page.url,
      url: page.url,
      sourceType: classification.sourceType,
      sourceStrength: classification.sourceStrength,
      sourceOrigin: "manual",
      text: page.rawText,
      createdAt
    };
  }

  function mergeMaterials(existing = [], pages = [], extractedAt = "") {
    const added = pages.map((page) => {
      const classification = classifyUsCompanySource(page);
      return {
        sourceUrl: page.url,
        sourceTitle: page.title,
        sourceType: classification.sourceType,
        sourceStrength: classification.sourceStrength,
        sourceOrigin: "manual",
        text: page.rawText,
        extractedAt
      };
    });
    const byUrl = new Map();
    for (const item of [...added, ...(Array.isArray(existing) ? existing : [])]) {
      const key = normalizeUrl(item?.sourceUrl || item?.url || "");
      if (key && !byUrl.has(key)) byUrl.set(key, item);
    }
    return Array.from(byUrl.values()).slice(0, 20);
  }

  return { buildSource, mergeMaterials };
}

function buildIdentityCompany(company) {
  return {
    ...company,
    nameEn: company.nameEn || company.companyName || company.title || "",
    companyName: company.companyName || company.nameEn || company.title || ""
  };
}

function markAttemptRelevance(attempts, acceptedPages, existingUrls = new Set()) {
  const accepted = new Set(acceptedPages.map((page) => normalizeUrl(page.url)).filter(Boolean));
  for (const attempt of attempts) {
    if (attempt.status !== "fetched") continue;
    const key = normalizeUrl(attempt.url);
    attempt.evaluationStatus = accepted.has(key) ? "supporting" : "rejected";
    attempt.evaluationReason = attempt.evaluationStatus === "rejected"
      ? (existingUrls.has(key) ? "该来源已经存在" : "内容与当前公司不匹配")
      : "";
  }
}

function attachAcceptedSourceIds(attempts = [], sources = []) {
  const byUrl = new Map(sources.map((source) => [normalizeUrl(source.url || source.sourceUrl), source.id]));
  for (const attempt of attempts) {
    attempt.sourceId = byUrl.get(normalizeUrl(attempt.url)) || attempt.sourceId || "";
  }
}

function fieldMappingsForUrl(analysis = {}, url = "") {
  const normalizedUrl = normalizeUrl(url);
  const evidence = [
    ...(Array.isArray(analysis?.sourceEvidence) ? analysis.sourceEvidence : []),
    ...(Array.isArray(analysis?.fieldConfidence) ? analysis.fieldConfidence : []),
    ...(Array.isArray(analysis?.translationProvenance?.citations)
      ? analysis.translationProvenance.citations.map((item) => ({
        ...item,
        field: item.fieldName,
        label: item.fieldName,
        sourceUrl: item.sourceUrl || item.originalUrl || item.originalSource?.url || ""
      }))
      : []),
    ...(Array.isArray(analysis?.fieldEvidence)
      ? analysis.fieldEvidence.flatMap((item) => (item.sources || []).map((source) => ({
        ...source,
        field: item.fieldKey,
        label: item.fieldLabel,
        sourceUrl: source.url || source.sourcePath || ""
      })))
      : [])
  ];
  const seen = new Set();
  return evidence
    .filter((item) => normalizeUrl(item?.sourceUrl || item?.url || "") === normalizedUrl)
    .map((item) => ({ field: item.field || item.fieldKey || "", label: item.label || item.fieldLabel || item.field || "" }))
    .filter((item) => {
      if (!item.field || seen.has(item.field)) return false;
      seen.add(item.field);
      return true;
    });
}

function lineageForUrl(analysis = {}, url = "") {
  const citations = Array.isArray(analysis?.translationProvenance?.citations)
    ? analysis.translationProvenance.citations
    : [];
  const normalizedUrl = normalizeUrl(url);
  const match = citations.find((item) => normalizeUrl(
    item?.sourceUrl || item?.originalUrl || item?.originalSource?.url || item?.translatedUrl || item?.url || ""
  ) === normalizedUrl);
  return {
    originalUrl: match?.originalUrl || match?.sourceUrl || match?.originalSource?.url || url,
    translatedFrom: match?.originalUrl || match?.sourceUrl || match?.originalSource?.url || "",
    language: analysis?.translationProvenance?.sourceLanguage || ""
  };
}

function mergeSources(existing = [], added = []) {
  const byUrl = new Map();
  for (const source of [...(Array.isArray(existing) ? existing : []), ...added]) {
    const key = normalizeUrl(source?.url || source?.sourceUrl || "");
    if (key) byUrl.set(key, source);
  }
  return Array.from(byUrl.values());
}

function buildAnalysisPages(existingSources = [], fetchedPages = []) {
  const byUrl = new Map();
  for (const item of [...(Array.isArray(fetchedPages) ? fetchedPages : []), ...(Array.isArray(existingSources) ? existingSources : [])]) {
    const url = normalizeUrl(item?.url || item?.sourceUrl || "");
    if (!url || byUrl.has(url)) continue;
    byUrl.set(url, {
      url: item.url || item.sourceUrl || "",
      title: item.title || item.sourceTitle || "",
      rawText: item.rawText || item.text || item.content || item.excerpt || "",
      sourceType: item.sourceType || item.type || "",
      sourceStrength: item.sourceStrength || ""
    });
  }
  return Array.from(byUrl.values());
}

function selectReconciledFields(company = {}) {
  const fields = [
    "companyAliases", "website", "domain", "oneLinerEn", "oneLinerZh", "descriptionZh",
    "positioningAssessment", "headquartersText", "ceo", "founders", "founderProfiles",
    "fundingAmount", "fundingRound", "investors", "shareholders", "confidence", "verificationIssues"
  ];
  return Object.fromEntries(fields
    .filter((field) => Object.prototype.hasOwnProperty.call(company, field))
    .map((field) => [field, company[field]]));
}

function mergeUrls(existing = [], added = []) {
  return Array.from(new Set([...(Array.isArray(existing) ? existing : []), ...added].map(normalizeUrl).filter(Boolean)));
}

module.exports = {
  attachAcceptedSourceIds,
  buildAnalysisPages,
  buildIdentityCompany,
  createSourceSupplementArtifacts,
  fieldMappingsForUrl,
  lineageForUrl,
  markAttemptRelevance,
  mergeSources,
  mergeUrls,
  normalizeUrl,
  selectReconciledFields
};
