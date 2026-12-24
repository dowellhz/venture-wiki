"use strict";

const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");

function normalizeExternalSearchQueries(queryItems, {
  fallbackKey = "检索",
  limit = 1,
  preferSectionKey = false
} = {}) {
  return (queryItems || [])
    .map((item, index) => normalizeExternalSearchQuery(item, index, {
      fallbackKey,
      preferSectionKey
    }))
    .filter((item) => item.query)
    .slice(0, Math.max(1, limit));
}

function normalizeExternalSearchQuery(item, index = 0, {
  fallbackKey = "检索",
  preferSectionKey = false
} = {}) {
  const metadata = item && typeof item === "object" ? item : {};
  const section = cleanText(metadata.section);
  const legacyKey = cleanText(metadata.key);
  const key = cleanText(
    preferSectionKey
      ? section || legacyKey || `${fallbackKey}${index + 1}`
      : legacyKey || section || `${fallbackKey}${index + 1}`
  );
  const query = cleanText(metadata.query ?? item);
  const researchGroup = cleanText(metadata.researchGroup || metadata.group || section || key);
  const intendedFields = normalizeStringList(
    metadata.intendedFields
    || metadata.fields
    || metadata.intendedField
    || metadata.field
    || section
  );
  const queryTerms = normalizeQueryTerms(metadata.queryTerms);
  return {
    ...metadata,
    queryId: cleanText(metadata.queryId || metadata.id || `${key}:${index + 1}`),
    key,
    section,
    query,
    researchGroup,
    intendedFields,
    ...(metadata.mode
      ? { mode: metadata.mode === "conflict_resolution" ? "conflict_resolution" : "evidence_gap" }
      : {}),
    ...(Array.isArray(metadata.queryTerms) ? { queryTerms } : {}),
    priority: normalizePriority(metadata.priority),
    language: cleanText(metadata.language || metadata.locale),
    providerRoute: cleanText(metadata.providerRoute || metadata.route)
  };
}

function normalizeQueryTerms(values = []) {
  return (Array.isArray(values) ? values : [])
    .map((item) => ({
      value: cleanText(item?.value || item?.term),
      status: cleanText(item?.status || "hypothesis").toLowerCase(),
      kind: cleanText(item?.kind || item?.type),
      sourceUrl: cleanText(item?.sourceUrl || item?.url),
      evidenceQuote: cleanText(item?.evidenceQuote || item?.quote)
    }))
    .filter((item) => item.value);
}

function normalizeExternalSearchHit(page = {}, {
  queryItem = {},
  provider = "",
  rank = 0
} = {}) {
  const url = cleanText(page.url || page.href);
  const canonicalUrl = canonicalizeSearchResultUrl(url);
  const intendedFields = normalizeStringList(
    page.intendedFields
    || page.fields
    || page.intendedField
    || queryItem.intendedFields
    || page.section
    || queryItem.section
  );
  const rawText = cleanText(page.rawText);
  const queryIds = normalizeStringList([
    ...(Array.isArray(page.queryIds) ? page.queryIds : []),
    page.queryId,
    queryItem.queryId
  ]);
  const queryKeys = normalizeStringList([
    ...(Array.isArray(page.queryKeys) ? page.queryKeys : []),
    page.queryKey,
    queryItem.key
  ]);
  return {
    ...page,
    url,
    canonicalUrl,
    queryId: queryIds[0] || "",
    queryIds,
    queryKey: queryKeys[0] || "",
    queryKeys,
    query: cleanText(page.query || queryItem.query),
    researchGroup: cleanText(
      page.researchGroup
      || page.group
      || queryItem.researchGroup
      || page.section
      || queryItem.section
    ),
    intendedFields,
    provider: cleanText(page.provider || provider),
    resultRank: normalizeRank(page.resultRank || page.rank || rank),
    language: cleanText(page.language || queryItem.language),
    providerRoute: cleanText(page.providerRoute || queryItem.providerRoute),
    evidenceState: rawText ? "fetched_source" : "search_hint"
  };
}

function normalizeExternalSearchHits(pages = [], options = {}) {
  return (pages || []).map((page, index) => normalizeExternalSearchHit(page, {
    ...options,
    rank: page?.resultRank || page?.rank || index + 1
  }));
}

function normalizeStringList(value) {
  const values = Array.isArray(value) ? value : [value];
  return Array.from(new Set(values.map(cleanText).filter(Boolean)));
}

function normalizePriority(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRank(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

module.exports = {
  normalizeExternalSearchHit,
  normalizeExternalSearchHits,
  normalizeExternalSearchQueries,
  normalizeExternalSearchQuery
};
