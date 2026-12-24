"use strict";

const { readPositiveInt } = require("./direct-bing-config.js");
const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");

function dedupePagesByUrl(pages = []) {
  const positions = new Map();
  const result = [];
  for (const page of pages || []) {
    const key = normalizeUrlForDedupe(page.url || "");
    if (!key) continue;
    if (!positions.has(key)) {
      positions.set(key, result.length);
      result.push(page);
      continue;
    }
    const index = positions.get(key);
    result[index] = mergeDuplicatePages(result[index], page);
  }
  return result;
}

function mergeDuplicatePages(existing = {}, incoming = {}) {
  const queryKeys = uniqueStrings([
    ...(Array.isArray(existing.queryKeys) ? existing.queryKeys : []),
    existing.queryKey,
    ...(Array.isArray(incoming.queryKeys) ? incoming.queryKeys : []),
    incoming.queryKey
  ]);
  const queryIds = uniqueStrings([
    ...(Array.isArray(existing.queryIds) ? existing.queryIds : []),
    existing.queryId,
    ...(Array.isArray(incoming.queryIds) ? incoming.queryIds : []),
    incoming.queryId
  ]);
  return {
    ...existing,
    queryKey: existing.queryKey || incoming.queryKey || queryKeys[0] || "",
    queryKeys,
    queryId: existing.queryId || incoming.queryId || queryIds[0] || "",
    queryIds
  };
}

function selectDiverseUsCompanyPages(pages = [], limit = 0, subject = "") {
  const max = readPositiveInt(limit, pages.length || 1);
  const list = Array.isArray(pages) ? pages.filter((page) => page?.url) : [];
  if (list.length <= max) return list.slice(0, max);
  const ranked = list.map((page, index) => ({
    page,
    index,
    host: hostnameFromUrl(page.url || ""),
    likelyCompanyOwned: isLikelyCompanyOwnedPage(page, subject),
    externalNews: isExternalNewsPage(page, subject),
    relevanceScore: searchResultRelevanceScore(page, subject),
    score: sourceDiversityScore(page, subject)
  })).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });
  const selected = [];
  const selectedKeys = new Set();
  const hostCounts = new Map();
  const maxCompanyOwned = max >= 4 ? 2 : max;
  const maxPerHost = max >= 4 ? 2 : max;
  const minExternalNews = max >= 5 ? 2 : (max >= 3 ? 1 : 0);

  function add(item, { enforceCaps = true } = {}) {
    const key = normalizeUrlForDedupe(item.page.url || "");
    if (!key || selectedKeys.has(key)) return false;
    const hostCount = hostCounts.get(item.host) || 0;
    const companyOwnedCount = selected.filter((old) => old.likelyCompanyOwned).length;
    if (enforceCaps && item.host && hostCount >= maxPerHost) return false;
    if (enforceCaps && item.likelyCompanyOwned && companyOwnedCount >= maxCompanyOwned) return false;
    selected.push(item);
    selectedKeys.add(key);
    hostCounts.set(item.host, hostCount + 1);
    return true;
  }

  const bestByResearchGroup = new Map();
  for (const item of ranked) {
    const group = researchGroupKey(item.page);
    if (!group || bestByResearchGroup.has(group)) continue;
    bestByResearchGroup.set(group, item);
  }
  for (const item of bestByResearchGroup.values()) {
    if (selected.length >= max) break;
    add(item);
  }

  for (const item of ranked.filter((row) => row.externalNews)) {
    if (selected.filter((old) => old.externalNews).length >= minExternalNews) break;
    add(item);
  }
  for (const item of ranked) {
    if (selected.length >= max) break;
    add(item);
  }
  for (const item of ranked) {
    if (selected.length >= max) break;
    add(item, { enforceCaps: false });
  }
  return selected.sort((a, b) => a.index - b.index).map((item) => item.page).slice(0, max);
}

function sourceDiversityScore(page = {}, subject = "") {
  let score = searchResultRelevanceScore(page, subject) * 2;
  if (isExternalNewsPage(page, subject)) score += 40;
  if (isKnownFundingNewsHost(hostnameFromUrl(page.url || ""))) score += 30;
  if (/BingNewsFallback/i.test(String(page.intent || ""))) score += 15;
  const rank = Number(page.resultRank || 0);
  if (Number.isFinite(rank) && rank > 0) score += Math.max(0, 12 - rank);
  return score;
}

function searchResultRelevanceScore(page = {}, subject = "") {
  const name = normalizeSearchText(subject);
  if (!name) return 0;
  const title = normalizeSearchText(page.title || "");
  const snippet = normalizeSearchText(page.searchSnippet || page.searchSummary || "");
  const url = normalizeSearchText(page.url || "");
  const compactName = compactSearchText(name);
  const compactTitle = compactSearchText(title);
  const compactSnippet = compactSearchText(snippet);
  const compactUrl = compactSearchText(url);
  let score = 0;
  if (compactName.length >= 4 && compactTitle.includes(compactName)) score += 80;
  if (compactName.length >= 4 && compactSnippet.includes(compactName)) score += 55;
  if (compactName.length >= 4 && compactUrl.includes(compactName)) score += 45;
  const tokens = significantSubjectTokens(name);
  for (const token of tokens) {
    if (title.includes(token)) score += 30;
    if (snippet.includes(token)) score += 20;
    if (url.includes(token)) score += 15;
  }
  return score;
}

function hasSearchResultSubjectSignal(page = {}, subject = "") {
  return searchResultRelevanceScore(page, subject) > 0;
}

function significantSubjectTokens(value = "") {
  return normalizeSearchText(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !GENERIC_COMPANY_TOKENS.has(token));
}

function normalizeSearchText(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function compactSearchText(value = "") {
  return normalizeSearchText(value).replace(/\s+/g, "");
}

function researchGroupKey(page = {}) {
  return String(page.section || page.researchGroup || page.queryKey || "").trim().toLowerCase();
}

const GENERIC_COMPANY_TOKENS = new Set([
  "company",
  "corporation",
  "incorporated",
  "labs",
  "limited",
  "software",
  "startup",
  "systems",
  "technologies",
  "technology"
]);

function isExternalNewsPage(page = {}, subject = "") {
  const host = hostnameFromUrl(page.url || "");
  if (!host || isLikelyCompanyOwnedPage(page, subject)) return false;
  if (isKnownFundingNewsHost(host)) return true;
  return /BingNewsFallback/i.test(String(page.intent || ""));
}

function isKnownFundingNewsHost(host = "") {
  return [
    "techcrunch.com",
    "news.crunchbase.com",
    "crunchbase.com",
    "siliconangle.com",
    "venturebeat.com",
    "prnewswire.com",
    "globenewswire.com",
    "businesswire.com",
    "reuters.com",
    "bloomberg.com",
    "forbes.com",
    "theinformation.com",
    "axios.com",
    "fortune.com",
    "pitchbook.com"
  ].some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isLikelyCompanyOwnedPage(page = {}, subject = "") {
  const host = hostnameFromUrl(page.url || "");
  const compactSubject = compactCompanyToken(subject);
  if (!host || compactSubject.length < 4) return false;
  const compactHost = host.replace(/[^a-z0-9]/g, "");
  return compactHost.includes(compactSubject);
}

function compactCompanyToken(value = "") {
  const tokens = String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !["inc", "corp", "corporation", "company", "co", "llc", "ltd", "ai", "labs", "technologies", "technology"].includes(token));
  return tokens[0] || "";
}

function hostnameFromUrl(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function normalizeUrlForDedupe(value = "") {
  return canonicalizeSearchResultUrl(value);
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  dedupePagesByUrl,
  hasSearchResultSubjectSignal,
  searchResultRelevanceScore,
  selectDiverseUsCompanyPages
};
