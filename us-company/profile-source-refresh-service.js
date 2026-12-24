"use strict";

const { classifyUsCompanySource, sourceStrengthRank } = require("./source-classifier.js");
const { sourceTypePriority } = require("./profile-source-priority.js");
const {
  buildUsCompanySearchIdentityContext,
  hostnameFromUrl
} = require("./search-identity-context.js");
const { evaluateProfileSourceIdentity } = require("./profile-source-identity-service.js");
const { applySourceCorrectionExclusions } = require("./source-correction-exclusion-service.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

const MIN_PARSED_TEXT_LENGTH = 20;

async function refreshUsCompanyExternalSources(company = {}, sources = [], options = {}) {
  const refresher = options.sourceRefreshService;
  if (!refresher || typeof refresher.refreshSources !== "function") {
    return { company, sources, addedSources: 0 };
  }
  return refresher.refreshSources({
    company,
    sources,
    context: options.context || {}
  });
}

function createUsCompanyProfileSourceRefreshService({
  searchPort = null
} = {}) {
  return {
    refreshSources: async ({ company, sources, context }) => {
      const sourceSafeInput = applySourceCorrectionExclusions(company, sources);
      company = sourceSafeInput.company;
      sources = sourceSafeInput.sources;
      const name = company.title || company.nameEn || company.companyName || "";
      const queries = buildExternalProfileRefreshQueries(company);
      if (!name || !queries.length || typeof searchPort?.search !== "function") {
        return { company, sources, addedSources: 0 };
      }
      const result = await searchPort.search(name, queries, {
        ...context,
        requireQueryCoverage: true,
        includeDomainHypotheses: buildUsCompanySearchIdentityContext(company).companyHost ? true : "always"
      });
      const pruned = pruneUnverifiedAutoRefreshSources(company, sources);
      const pages = selectExternalProfilePages(
        company,
        result.pages || [],
        pruned.sources,
        searchPort.limits?.maxAddedSources
      );
      const addedSourceRows = pages.map((page, index) => pageToUsCompanySource(company, page, index));
      const addedMaterials = pages.map(pageToUsCompanyMaterial);
      const mergedSources = mergeUsCompanySources(pruned.sources, addedSourceRows);
      const retainedMaterials = removeSourcesByUrl(company.sourceMaterials, pruned.removedUrls);
      const retainedUrls = removeUrls(company.sourceUrls, pruned.removedUrls);
      const refreshed = applySourceCorrectionExclusions({
          ...company,
          sourceMaterials: mergeUsCompanySourceMaterials(retainedMaterials, addedMaterials),
          sourceUrls: Array.from(new Set([...retainedUrls, ...pages.map((page) => page.url)].filter(Boolean)))
        }, mergedSources);
      return {
        company: refreshed.company,
        sources: refreshed.sources,
        addedSources: addedSourceRows.length,
        removedSources: new Set([...pruned.removedUrls, ...sourceSafeInput.removedUrls, ...refreshed.removedUrls]).size,
        searchedQueries: queries.map((item) => item.key),
        providerPages: Array.isArray(result.pages) ? result.pages.length : 0
      };
    }
  };
}

function buildExternalProfileRefreshQueries(company = {}) {
  const name = company.title || company.nameEn || company.companyName || "";
  if (!name) return [];
  const quoted = `"${String(name).replace(/"/g, "")}"`;
  const identity = buildUsCompanySearchIdentityContext(company);
  const companyHost = identity.companyHost;
  const businessQualifier = identity.descriptorQualifier || identity.domainQualifier;
  const entityQualifier = identity.descriptorQualifier || identity.founderQualifier || identity.domainQualifier;
  const excludeOfficial = companyHost ? `-${companyHost}` : "";
  return [
    { key: "official_profile", section: "company_profile", query: [quoted, companyHost ? "" : entityQualifier, "about company team", companyHost ? `site:${companyHost}` : "official website"].filter(Boolean).join(" ") },
    { key: "official_products", section: "company_profile", query: [quoted, identity.descriptorQualifier, "product platform services customers", companyHost ? `site:${companyHost}` : "official"].filter(Boolean).join(" ") },
    { key: "external_business", section: "company_profile", query: [quoted, businessQualifier, "business model pricing customers revenue", excludeOfficial].filter(Boolean).join(" ") },
    { key: "external_progress", section: "company_profile", query: [quoted, businessQualifier, "ARR revenue customers adoption growth milestones", excludeOfficial].filter(Boolean).join(" ") },
    { key: "external_competition", section: "company_profile", query: [quoted, businessQualifier, "competitors alternatives market landscape", excludeOfficial].filter(Boolean).join(" ") },
    { key: "external_funding", section: "funding_event", query: [quoted, identity.domainQualifier || identity.founderQualifier, company.fundingAmount || "", "funding valuation investors TechCrunch VentureBeat Reuters", excludeOfficial].filter(Boolean).join(" ") },
    { key: "external_founders", section: "company_profile", query: [quoted, identity.founderQualifier, "founders CEO leadership background interview", excludeOfficial].filter(Boolean).join(" ") },
    { key: "external_risks", section: "company_profile", query: [quoted, businessQualifier, "lawsuit regulation risks challenges competition", excludeOfficial].filter(Boolean).join(" ") }
  ].map((item) => ({ ...item, query: item.query.replace(/\s+/g, " ").trim() }));
}

function selectExternalProfilePages(company = {}, pages = [], existingSources = [], limit = 8) {
  const identityCompany = typeof company === "string" ? { nameEn: company } : company;
  const existingUrls = new Set((existingSources || []).map((source) => normalizeUrl(source.url || source.sourceUrl || "")).filter(Boolean));
  const seen = new Set();
  return (pages || [])
    .filter((page) => {
      const url = normalizeUrl(page.url || "");
      if (!url || existingUrls.has(url) || seen.has(url)) return false;
      seen.add(url);
      const classification = classifyUsCompanySource(page);
      if (classification.blocked || classification.sourceType === "manual") return false;
      if (!readSourceEvidenceText(page)) return false;
      return evaluateProfileSourceIdentity(identityCompany, page).decision === "accepted";
    })
    .sort(compareExternalProfilePages)
    .slice(0, Math.max(1, Number(limit) || 8));
}

function compareExternalProfilePages(a = {}, b = {}) {
  const leftClassification = classifyUsCompanySource(a);
  const rightClassification = classifyUsCompanySource(b);
  const leftStrength = sourceStrengthRank(leftClassification.sourceStrength);
  const rightStrength = sourceStrengthRank(rightClassification.sourceStrength);
  if (leftStrength !== rightStrength) return rightStrength - leftStrength;
  const left = sourceTypePriority(leftClassification.sourceType);
  const right = sourceTypePriority(rightClassification.sourceType);
  if (left !== right) return left - right;
  return String(a.url || "").localeCompare(String(b.url || ""));
}

function pageToUsCompanySource(company = {}, page = {}, index = 0) {
  const classification = classifyUsCompanySource(page);
  const idBase = company.id || normalizeLookup(company.title || company.nameEn || company.companyName || "us_company");
  return {
    id: `${idBase}:refresh_source_${Date.now()}_${index + 1}`,
    title: page.title || page.url || "US company external source",
    url: page.url || "",
    sourceUrl: page.url || "",
    sourceTitle: page.title || page.url || "",
    sourceType: classification.sourceType,
    sourceOrigin: "profile_source_refresh",
    sourceStrength: classification.sourceStrength,
    sourceAcquisitionStatus: page.sourceAcquisitionStatus || "",
    text: page.rawText || page.searchSummary || page.searchSnippet || "",
    createdAt: page.crawledAt || new Date().toISOString()
  };
}

function pageToUsCompanyMaterial(page = {}) {
  const classification = classifyUsCompanySource(page);
  return {
    sourceUrl: page.url || "",
    sourceTitle: page.title || page.url || "",
    sourceType: classification.sourceType,
    sourceOrigin: "profile_source_refresh",
    sourceStrength: classification.sourceStrength,
    text: page.rawText || page.searchSummary || page.searchSnippet || "",
    extractedAt: page.crawledAt || new Date().toISOString()
  };
}

function mergeUsCompanySources(existing = [], added = []) {
  const merged = [];
  const seen = new Set();
  for (const item of [...(added || []), ...(existing || [])]) {
    const normalized = normalizeUsCompanySourceMetadata(item);
    if (normalized.blocked) continue;
    if (isEmptyDomainHypothesisSource(normalized)) continue;
    const key = normalizeUrl(normalized.url || normalized.sourceUrl || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(normalized);
  }
  return merged;
}

function mergeUsCompanySourceMaterials(existing = [], added = []) {
  const merged = [];
  const seen = new Set();
  for (const item of [...(added || []), ...(Array.isArray(existing) ? existing : [])]) {
    const normalized = normalizeUsCompanySourceMetadata(item);
    if (normalized.blocked) continue;
    if (isEmptyDomainHypothesisSource(normalized)) continue;
    const key = normalizeUrl(normalized.sourceUrl || normalized.url || "") || String(normalized.sourceTitle || normalized.title || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(normalized);
  }
  return merged.slice(0, 16);
}

function normalizeUsCompanySourceMetadata(item = {}) {
  const sourceType = item.sourceType || item.type || "";
  if (sourceType === "manual") return { ...item, sourceType: "manual", sourceStrength: item.sourceStrength || "strong" };
  const classification = classifyUsCompanySource({
    url: item.url || item.sourceUrl || "",
    title: item.title || item.sourceTitle || "",
    searchSummary: item.searchSummary || item.summary || item.excerpt || "",
    searchSnippet: item.searchSnippet || "",
    rawText: item.text || item.rawText || item.content || item.excerpt || ""
  });
  return {
    ...item,
    sourceType: classification.sourceType,
    sourceStrength: classification.sourceStrength,
    blocked: classification.blocked || undefined
  };
}

function readSourceEvidenceText(item = {}) {
  return String(item.rawText || item.text || item.searchSummary || item.searchSnippet || item.content || item.excerpt || "").trim();
}

function pruneUnverifiedAutoRefreshSources(company = {}, sources = []) {
  const retained = [];
  const removedUrls = new Set();
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!isAutoRefreshSource(source) || evaluateProfileSourceIdentity(company, source).decision === "accepted") {
      retained.push(source);
      continue;
    }
    const url = normalizeUrl(source.url || source.sourceUrl || "");
    if (url) removedUrls.add(url);
  }
  return { sources: retained, removedUrls };
}

function isAutoRefreshSource(source = {}) {
  return source.sourceOrigin === "profile_source_refresh"
    || /:refresh_source_/.test(String(source.id || ""));
}

function removeSourcesByUrl(sources = [], removedUrls = new Set()) {
  return (Array.isArray(sources) ? sources : []).filter((source) => (
    !removedUrls.has(normalizeUrl(source.sourceUrl || source.url || ""))
  ));
}

function removeUrls(urls = [], removedUrls = new Set()) {
  return (Array.isArray(urls) ? urls : []).filter((url) => !removedUrls.has(normalizeUrl(url)));
}

function isEmptyDomainHypothesisSource(item = {}) {
  const status = String(item.sourceAcquisitionStatus || "").trim();
  const title = String(item.title || item.sourceTitle || "").trim().toLowerCase();
  const isHypothesis = status === "unverified_domain_hypothesis"
    || title.endsWith(" possible official domain");
  return isHypothesis && readSourceEvidenceText(item).length < MIN_PARSED_TEXT_LENGTH;
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

module.exports = {
  buildExternalProfileRefreshQueries,
  createUsCompanyProfileSourceRefreshService,
  refreshUsCompanyExternalSources,
  selectExternalProfilePages,
  _test: {
    compareExternalProfilePages,
    hostnameFromUrl,
    mergeUsCompanySourceMaterials,
    mergeUsCompanySources,
    normalizeUrl,
    normalizeUsCompanySourceMetadata,
    isEmptyDomainHypothesisSource,
    pageToUsCompanyMaterial,
    pageToUsCompanySource,
    pruneUnverifiedAutoRefreshSources
  }
};
