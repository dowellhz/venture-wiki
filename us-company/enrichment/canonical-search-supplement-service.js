"use strict";

function createCanonicalSearchSupplementService({
  buildUsCompanyEnrichmentQueries,
  classifySearchPages,
  filterPagesForAiNormalization,
  filterAiPatchBlockedSources,
  applyAiCandidatePatch,
  mergeCandidateSourcePage,
  filterSourceCorrectionExcludedPages = (pages) => Array.isArray(pages) ? pages : [],
  normalizeCandidateWithAi,
  log,
  normalizeText
} = {}) {
  const normalize = requireDependency(normalizeText, "normalizeText");

  async function runCanonicalNameSupplement({
    candidate = {},
    normalizedCandidate = {},
    originalName = "",
    queries = [],
    searchResult = {},
    pages = [],
    sourceSafetyClassifications = [],
    aiPatch = null,
    searchPort = null,
    aiNormalizer = null,
    context = {}
  } = {}) {
    if (!shouldRunCanonicalNameSupplement(candidate, normalizedCandidate, originalName, normalize)) {
      return { queries, searchResult, pages, sourceSafetyClassifications, aiPatch, normalizedCandidate };
    }
    const canonicalName = String(normalizedCandidate.nameEn || normalizedCandidate.companyName || "").trim();
    const supplementalQueries = buildUsCompanyEnrichmentQueries(normalizedCandidate);
    log?.(`canonical-search-start id=${candidate.id || ""} from=${originalName} to=${canonicalName} queries=${supplementalQueries.length}`);
    const supplementalResult = searchPort?.search
      ? await searchPort.search(canonicalName, supplementalQueries, {
        ...context,
        queryLimit: Math.min(supplementalQueries.length, 10),
        maxCandidatePages: 12,
        maxHydratedPages: 12,
        targetUsablePages: 8,
        searchResultLimit: 6,
        requireQueryCoverage: true
      })
      : { pages: [], urls: [], text: "", providers: [] };
    log?.(`canonical-search-finish id=${candidate.id || ""} name=${canonicalName} pages=${Array.isArray(supplementalResult.pages) ? supplementalResult.pages.length : 0} providers=${(supplementalResult.providers || []).join(",")}`);
    const nextQueries = mergeQueries(queries, supplementalQueries);
    const nextSearchResult = mergeSearchResults(searchResult, supplementalResult);
    const nextPages = mergeCandidateSourcePage(normalizedCandidate, [
      ...pages,
      ...(Array.isArray(supplementalResult.pages) ? supplementalResult.pages : [])
    ]);
    const nextClassifications = classifySearchPages(nextPages, new Date().toISOString());
    const aiPages = filterPagesForAiNormalization(
      filterSourceCorrectionExcludedPages(nextPages, candidate.sourceCorrection),
      nextClassifications
    );
    log?.(`canonical-ai-start id=${candidate.id || ""} name=${canonicalName} pages=${aiPages.length} filtered=${nextPages.length - aiPages.length}`);
    const rawAiPatch = await normalizeCandidateWithAi(aiNormalizer, normalizedCandidate, aiPages, context);
    const nextAiPatch = mergeAiPatches(aiPatch, filterAiPatchBlockedSources(rawAiPatch, nextClassifications));
    const nextNormalizedCandidate = applyAiCandidatePatch(candidate, nextAiPatch);
    log?.(`canonical-ai-finish id=${candidate.id || ""} name=${canonicalName} aiError=${nextAiPatch?.aiNormalizationError || ""}`);
    return {
      queries: nextQueries,
      searchResult: nextSearchResult,
      pages: nextPages,
      sourceSafetyClassifications: nextClassifications,
      aiPatch: nextAiPatch,
      normalizedCandidate: nextNormalizedCandidate
    };
  }

  return { runCanonicalNameSupplement };
}

function shouldRunCanonicalNameSupplement(originalCandidate = {}, normalizedCandidate = {}, originalName = "", normalize) {
  const before = normalizeCandidateSearchName(originalName || originalCandidate.nameEn || originalCandidate.companyName, normalize);
  const after = normalizeCandidateSearchName(normalizedCandidate.nameEn || normalizedCandidate.companyName, normalize);
  if (!after || !before || before === after) return false;
  if (compactCompanyNameKey(before) === compactCompanyNameKey(after)) return false;
  if (isWeakCanonicalSearchName(after, normalize)) return false;
  if (isWeakCanonicalSearchName(before, normalize)) return true;
  return !before.includes(after) && !after.includes(before);
}

function compactCompanyNameKey(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizeCandidateSearchName(value = "", normalize) {
  return normalize(value).toLowerCase().replace(/\s+/g, " ").trim();
}

function isWeakCanonicalSearchName(value = "", normalize = (input) => String(input || "")) {
  const text = normalizeCandidateSearchName(value, normalize);
  if (!text) return true;
  if (/^(robotaxis|general|sector|scaled|sail|ai|a new|this new startup|startup|company|snapshot)$/.test(text)) return true;
  if (/^(?:san francisco\s+)?video search startup$/.test(text)) return true;
  if (/^(?:ai\s+)?search engine startup$/.test(text)) return true;
  return false;
}

function mergeQueries(a = [], b = []) {
  const seen = new Set();
  const merged = [];
  for (const item of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    const key = String(item?.query || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

function mergeSearchResults(a = {}, b = {}) {
  return {
    pages: mergePages(a.pages, b.pages),
    urls: Array.from(new Set([...(a.urls || []), ...(b.urls || [])].filter(Boolean))),
    text: [a.text, b.text].filter(Boolean).join("\n"),
    providers: Array.from(new Set([...(a.providers || []), ...(b.providers || [])].filter(Boolean)))
  };
}

function mergePages(a = [], b = []) {
  const byKey = new Map();
  for (const page of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    const key = String(page?.url || page?.title || "").toLowerCase();
    if (!key) continue;
    byKey.set(key, { ...(byKey.get(key) || {}), ...page });
  }
  return Array.from(byKey.values());
}

function mergeAiPatches(a = null, b = null) {
  if (!b || typeof b !== "object" || b.aiNormalizationError) return a;
  if (!a || typeof a !== "object" || a.aiNormalizationError) return b;
  return {
    ...a,
    ...b,
    relevantSourceUrls: mergeStringArrays(a.relevantSourceUrls, b.relevantSourceUrls),
    strongSourceUrls: mergeStringArrays(a.strongSourceUrls, b.strongSourceUrls),
    companyAliases: mergeStringArrays(a.companyAliases, b.companyAliases),
    verificationIssues: mergeStringArrays(a.verificationIssues, b.verificationIssues),
    founders: mergeStringArrays(a.founders, b.founders),
    fundingEvents: mergeObjectArrays(a.fundingEvents, b.fundingEvents),
    founderProfiles: mergeObjectArrays(a.founderProfiles, b.founderProfiles),
    sourceIdentityAssessments: mergeSourceIdentityAssessments(
      a.sourceIdentityAssessments,
      b.sourceIdentityAssessments
    )
  };
}

function mergeSourceIdentityAssessments(a = [], b = []) {
  const byUrl = new Map();
  for (const item of [
    ...(Array.isArray(a) ? a : []),
    ...(Array.isArray(b) ? b : [])
  ]) {
    const key = String(item?.url || item?.sourceUrl || "").trim().toLowerCase();
    if (!key) continue;
    byUrl.set(key, item);
  }
  return Array.from(byUrl.values());
}

function mergeStringArrays(a = [], b = []) {
  return Array.from(new Set([
    ...(Array.isArray(a) ? a : []),
    ...(Array.isArray(b) ? b : [])
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

function mergeObjectArrays(a = [], b = []) {
  const seen = new Set();
  const merged = [];
  for (const item of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!item || typeof item !== "object") continue;
    const key = JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

function requireDependency(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} dependency must be a function`);
  return value;
}

module.exports = {
  createCanonicalSearchSupplementService,
  isWeakCanonicalSearchName,
  mergeAiPatches,
  shouldRunCanonicalNameSupplement
};
