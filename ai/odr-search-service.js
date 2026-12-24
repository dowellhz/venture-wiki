"use strict";

function createOdrSearchService({
  crawlerService = null,
  usCrawlerService = null,
  wikiSearchService = null
} = {}) {
  async function search(payload = {}) {
    const query = String(payload.query || payload.subject || "").trim();
    if (!query) return { ok: false, error: "query is required", results: [] };
    const limit = clampLimit(payload.limit, 8);
    const scope = normalizeScope(payload.scope);
    const region = normalizeRegion(payload.region);
    const tasks = [];
    if (scope === "wiki" || scope === "mixed") tasks.push(searchWiki(query, limit));
    if (scope === "web" || scope === "mixed") tasks.push(searchWeb(query, limit, region, payload));
    const settled = await Promise.allSettled(tasks);
    const results = blendOdrSearchResults(
      settled.flatMap((item) => item.status === "fulfilled" ? item.value : []),
      limit,
      scope
    );
    return {
      ok: true,
      query,
      region: region || "",
      scope,
      results
    };
  }

  async function searchWiki(query, limit) {
    if (!wikiSearchService?.searchWikiEntries) return [];
    const result = await wikiSearchService.searchWikiEntries({ query, limit });
    return (result.results || []).map((item) => ({
      title: cleanText(item.title || item.sourceTitle || "Wiki 匹配"),
      url: (item.entryId || item.id) ? `wiki://entry/${item.entryId || item.id}` : "",
      snippet: cleanText(item.snippet || item.summary || ""),
      publishedAt: "",
      sourceType: "wiki",
      confidence: normalizeWikiConfidence(item.score),
      metadata: compactObject({
        entryId: item.entryId || item.id || "",
        type: item.type || "",
        method: item.method || result.mode || ""
      })
    }));
  }

  async function searchWeb(query, limit, region, payload = {}) {
    const service = region === "us" ? (usCrawlerService || crawlerService) : crawlerService;
    if (!service?.fetchConfiguredSearchInfo && !service?.fetchCompanyInfoByQueries) return [];
    const subject = String(payload.subject || query).trim();
    const queryItems = [{
      key: "odr",
      section: "ODR 搜索",
      query
    }];
    const searchMethod = payload.strictSubjectMatch && service.fetchCompanyInfoByQueries
      ? service.fetchCompanyInfoByQueries.bind(service)
      : (service.fetchConfiguredSearchInfo || service.fetchCompanyInfoByQueries).bind(service);
    const result = await searchMethod(subject, queryItems, {
      minParsedTextLength: Number(payload.minParsedTextLength || 120)
    });
    return (result.pages || []).slice(0, Math.max(1, Number(limit) || 10)).map((page) => ({
      title: cleanText(page.title || page.url || "搜索结果"),
      url: cleanText(page.url || ""),
      snippet: cleanText(page.searchSummary || page.searchSnippet || page.rawText || "", 600),
      publishedAt: cleanText(page.publishedAt || page.date || ""),
      sourceType: "web",
      confidence: page.rawText ? 0.82 : 0.68,
      metadata: compactObject({
        query: page.query || query,
        section: page.section || "",
        provider: page.provider || page.scope || page.intent || ""
      })
    }));
  }

  return { search };
}

function normalizeScope(value) {
  const scope = String(value || "mixed").trim().toLowerCase();
  if (scope === "web" || scope === "wiki" || scope === "mixed") return scope;
  return "mixed";
}

function normalizeRegion(value) {
  const region = String(value || "").trim().toLowerCase();
  if (region === "us" || region === "usa" || region === "overseas") return "us";
  if (region === "cn" || region === "china") return "cn";
  return "";
}

function clampLimit(value, fallback = 8) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(Math.floor(parsed), 20));
}

function dedupeOdrSearchResults(results = [], limit = 8) {
  const byKey = new Map();
  for (const item of results || []) {
    const normalized = normalizeOdrSearchResult(item);
    const key = normalized.url || normalized.title;
    if (!key) continue;
    const current = byKey.get(key);
    if (!current || normalized.confidence > current.confidence) byKey.set(key, normalized);
  }
  return Array.from(byKey.values())
    .sort((a, b) => Number(b.confidence || 0) - Number(a.confidence || 0))
    .slice(0, clampLimit(limit));
}

function blendOdrSearchResults(results = [], limit = 8, scope = "mixed") {
  const boundedLimit = clampLimit(limit);
  if (scope !== "mixed") return dedupeOdrSearchResults(results, boundedLimit);
  const wikiResults = dedupeOdrSearchResults(
    (results || []).filter((item) => item.sourceType === "wiki"),
    20
  );
  const webResults = dedupeOdrSearchResults(
    (results || []).filter((item) => item.sourceType !== "wiki"),
    20
  );
  const blended = [];
  for (let index = 0; blended.length < boundedLimit; index += 1) {
    const before = blended.length;
    if (wikiResults[index]) blended.push(wikiResults[index]);
    if (blended.length < boundedLimit && webResults[index]) blended.push(webResults[index]);
    if (blended.length === before) break;
  }
  return blended;
}

function normalizeOdrSearchResult(item = {}) {
  return {
    title: cleanText(item.title || item.url || ""),
    url: cleanText(item.url || ""),
    snippet: cleanText(item.snippet || item.summary || item.searchSummary || "", 600),
    publishedAt: cleanText(item.publishedAt || ""),
    sourceType: cleanText(item.sourceType || "web"),
    confidence: normalizeConfidence(item.confidence),
    metadata: item.metadata && typeof item.metadata === "object" ? item.metadata : {}
  };
}

function normalizeConfidence(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0.5;
  return Math.max(0, Math.min(score, 1));
}

function normalizeWikiConfidence(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0.5;
  return normalizeConfidence(score >= 0 && score <= 1 ? score : score / 120);
}

function cleanText(value, maxLength = 240) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function compactObject(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => String(item || "").trim()));
}

module.exports = {
  blendOdrSearchResults,
  createOdrSearchService,
  dedupeOdrSearchResults
};
