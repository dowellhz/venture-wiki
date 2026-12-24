const {
  extractBingResultItems,
  extractBingRssResultItems,
  extractRawHttpUrls,
  extractSearchResultItems,
  isUsefulPublicUrl
} = require("./url-utils.js");
const {
  createUsSearchDebugRecorder,
  shouldDebugUsSearch
} = require("./us-search-debug.js");
const {
  isNewsSearchChromeUrl,
  isUsCompanyRadarSearchNoise
} = require("./us-search-noise-filter.js");
const {
  buildDirectBingNewsSearchUrl,
  buildDirectBingRssSearchUrl,
  buildDirectBingSearchUrl,
  directBingBaseUrls,
  directBingHeaders,
  normalizeDirectBingBaseUrl,
  originLabel,
  readPositiveInt
} = require("./direct-bing-config.js");
const {
  dedupePagesByUrl,
  hasSearchResultSubjectSignal,
  selectDiverseUsCompanyPages
} = require("./us-search-page-selector.js");
const {
  buildUsCompanyDomainHypothesisPages
} = require("./us-company-domain-hypothesis.js");
const { searchFailureStatusCode, searchFailureMessage } = require("./search-provider-failover-policy.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createUsCompanySearchService({
  appendAuditEvent = async () => {},
  throwIfAborted = () => {},
  isAbortError = () => false,
  reportCrawlProgress = () => {},
  fetchImpl = (...args) => fetch(...args),
  buildDomainHypothesisPages = buildUsCompanyDomainHypothesisPages,
  maxSearchQueries = 3,
  maxCandidatePages = 6,
  resultLimit = 4,
  configuredScopes = ["us_company_radar"]
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const allowedScopes = new Set((Array.isArray(configuredScopes) ? configuredScopes : [configuredScopes])
    .map((scope) => String(scope || "").trim())
    .filter(Boolean));
  const shouldPropagateAbort = (error, context) => isSearchAbort(error, context, isAbortError);
  const fetchDirectBingNewsResultUncached = createDirectBingNewsFetcher({
    fetchImpl, resultLimit, shouldPropagateAbort
  });

  function shouldUseDirectBing(config = {}) {
    return allowedScopes.has(String(config?.scope || "").trim());
  }

  async function fetchDirectBingSearchResult(subject, queries, context = {}, config = {}) {
    const pages = [];
    const failures = [];
    let successfulBingResponseCount = 0;
    const queryLimit = readPositiveInt(context.queryLimit, maxSearchQueries);
    const candidateLimit = readPositiveInt(context.maxCandidatePages, maxCandidatePages);
    const perQueryResultLimit = readPositiveInt(context.searchResultLimit, resultLimit);
    const baseUrls = directBingBaseUrls(config);
    const debug = createUsSearchDebugRecorder({
      appendAuditEvent,
      enabled: shouldDebugUsSearch(config, context),
      subject,
      queryCount: (queries || []).length,
      baseUrls: baseUrls.map(originLabel)
    });
    for (const item of (queries || []).slice(0, Math.max(1, Math.min(queryLimit, queries.length || queryLimit)))) {
      throwIfAborted(context.signal);
      let foundForQuery = false;
      const responsesBeforeQuery = successfulBingResponseCount;
      const weakPages = [];
      for (const baseUrl of baseUrls) {
        const searchUrl = buildDirectBingSearchUrl(item.query, baseUrl, {
          pageNo: 1,
          limit: perQueryResultLimit
        });
        const startedAt = Date.now();
        try {
          reportCrawlProgress(context, `正在直连 Bing 兜底：${item.key}`, `${item.query} @ ${originLabel(baseUrl)}`);
          const firstPage = await fetchDirectBingWebResult(subject, item, context, config, baseUrl, 1, perQueryResultLimit);
          successfulBingResponseCount += 1;
          let webPages = firstPage.filteredPages.slice(0, perQueryResultLimit);
          let secondPage = null;
          if (firstPage.source !== "rss"
            && webPages.some((page) => hasSearchResultSubjectSignal(page, subject))
            && webPages.length < perQueryResultLimit
            && readPositiveInt(context.maxSearchPages, 2) > 1) {
            try {
              secondPage = await fetchDirectBingWebResult(subject, item, context, config, baseUrl, 2, perQueryResultLimit);
              webPages = dedupePagesByUrl([...webPages, ...secondPage.filteredPages]).slice(0, perQueryResultLimit);
            } catch (error) {
              if (shouldPropagateAbort(error, context)) throw error;
              failures.push(bingFailure(error, item, baseUrl, "web", 2));
            }
          }
          let newsResult = { pages: [], rawUrlCount: 0, usefulUrlCount: 0, noiseFilteredCount: 0 };
          if (isFundingSearchItem(item)) {
            newsResult = await fetchDirectBingNewsResult(subject, item, context, perQueryResultLimit, baseUrl);
            if (newsResult.failure) failures.push(newsResult.failure);
          }
          const queryPages = dedupePagesByUrl([...newsResult.pages, ...webPages]);
          const relevantPages = queryPages.filter((page) => hasSearchResultSubjectSignal(page, subject));
          weakPages.push(...queryPages.filter((page) => !hasSearchResultSubjectSignal(page, subject)));
          debug.recordAttempt({
            key: item.key,
            query: item.query,
            baseUrl: originLabel(baseUrl),
            searchUrl,
            searchPages: secondPage ? 2 : 1,
            rawResultUrls: firstPage.rawResultUrls.length + (secondPage?.rawResultUrls.length || 0) + newsResult.rawUrlCount,
            usefulResultUrls: firstPage.usefulResultUrls.length + (secondPage?.usefulResultUrls.length || 0) + newsResult.usefulUrlCount,
            noiseFilteredUrls: firstPage.noiseFilteredCount + (secondPage?.noiseFilteredCount || 0) + newsResult.noiseFilteredCount,
            acceptedWebUrls: webPages.length,
            acceptedNewsUrls: newsResult.pages.length,
            subjectRelevantUrls: relevantPages.length,
            found: relevantPages.length > 0,
            durationMs: Date.now() - startedAt
          });
          if (relevantPages.length) {
            pages.push(...relevantPages);
            foundForQuery = true;
            break;
          }
        } catch (error) {
          if (shouldPropagateAbort(error, context)) throw error;
          failures.push(bingFailure(error, item, baseUrl, "web", 1));
          debug.recordAttempt({
            key: item.key,
            query: item.query,
            baseUrl: originLabel(baseUrl),
            searchUrl,
            durationMs: Date.now() - startedAt,
            error: error.message
          });
        }
      }
      if (!foundForQuery && weakPages.length) {
        pages.push(...selectDiverseUsCompanyPages(dedupePagesByUrl(weakPages), 1, subject));
      }
      if (!foundForQuery && baseUrls.length > 1 && successfulBingResponseCount > responsesBeforeQuery) failures.push({
        code: "SEARCH_PROVIDER_EMPTY", provider: "BingDirect", query: item.query || "", queryKey: item.key || "",
        message: `${item.key}: no usable Bing results from ${baseUrls.length} base urls`
      });
      if (pages.length >= candidateLimit * 2 && context.requireQueryCoverage !== true) break;
    }
    const forceDomainHypotheses = context.includeDomainHypotheses === "always";
    if (String(config?.scope || "") === "us_company_radar"
      && context.includeDomainHypotheses !== false
      && successfulBingResponseCount > 0
      && (forceDomainHypotheses || !pages.some((page) => hasSearchResultSubjectSignal(page, subject)))) {
      pages.push(...buildDomainHypothesisPages(subject));
    }
    const dedupedPages = selectDiverseUsCompanyPages(dedupePagesByUrl(pages), candidateLimit, subject);
    await audit.record("crawler.configured_search.bing_fallback", {
      actor: "搜索聚合",
      subject,
      urls: dedupedPages.length,
      queries: (queries || []).map((item) => item.key),
      resultUrls: dedupedPages.slice(0, 12).map((page) => ({
        query: page.query || "",
        intent: page.intent || "",
        url: page.url || ""
      })),
      failures: failures.slice(0, 3)
    });
    await debug.flush({ selectedUrls: dedupedPages.length, failures });
    return { pages: dedupedPages, failures };
  }

  async function fetchDirectBingSearchPages(subject, queries, context = {}, config = {}) {
    const result = await fetchDirectBingSearchResult(subject, queries, context, config);
    return result.pages;
  }

  function runSearchUnit(kind, input, context, action) {
    throwIfAborted(context.signal);
    return context.searchCheckpoint?.run
      ? context.searchCheckpoint.run({ provider: "BingDirect", operation: `bing-${kind}-parsed-v1`, ...input }, action,
        { shouldPersist: (result) => !result.error })
      : action();
  }

  async function fetchDirectBingWebResult(subject, item, context, config, baseUrl, pageNo, limit) {
    const result = await runSearchUnit("web", { subject, item, scope: config.scope || "",
      url: buildDirectBingSearchUrl(item.query, baseUrl, { pageNo, limit }) }, context,
      () => fetchDirectBingWebResultUncached(item, context, config, baseUrl, pageNo, limit));
    if (pageNo === 1 && !result.filteredPages.some((page) => hasSearchResultSubjectSignal(page, subject))) {
      const rssResult = await fetchDirectBingRssResult(item, context, config, baseUrl, limit);
      if (rssResult.filteredPages.some((page) => hasSearchResultSubjectSignal(page, subject))) return rssResult;
    }
    return result;
  }

  async function fetchDirectBingRssResult(item, context, config, baseUrl, limit) {
    try {
      return await runSearchUnit("rss", { item, scope: config.scope || "",
        url: buildDirectBingRssSearchUrl(item.query, baseUrl, { limit }) }, context,
        () => fetchDirectBingRssResultUncached(item, context, config, baseUrl, limit));
    } catch (error) {
      if (error && typeof error === "object") error.searchOperation = "rss";
      throw error;
    }
  }

  function fetchDirectBingNewsResult(subject, item, context, limit, baseUrl) {
    return runSearchUnit("news", { subject, item, limit,
      url: buildDirectBingNewsSearchUrl(item.query, baseUrl) }, context,
      () => fetchDirectBingNewsResultUncached(subject, item, context, limit, baseUrl));
  }

  async function fetchDirectBingWebResultUncached(item, context, config, baseUrl, pageNo, perQueryResultLimit) {
    const searchUrl = buildDirectBingSearchUrl(item.query, baseUrl, {
      pageNo,
      limit: perQueryResultLimit
    });
    const response = await fetchImpl(searchUrl, {
      headers: directBingHeaders(),
      signal: context.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const rawResultItems = extractBingResultItems(html, searchUrl);
    const rawResultUrls = rawResultItems.map((result) => result.url);
    const usefulResultItems = rawResultItems.filter((result) => isUsefulPublicUrl(result.url));
    const usefulResultUrls = usefulResultItems.map((result) => result.url);
    const candidatePages = usefulResultItems.map((result) => searchPageFromResult(result, item, config, "BingFallback"));
    const filteredPages = candidatePages.filter((page) => !isUsCompanyRadarSearchNoise(page));
    return {
      searchUrl,
      rawResultUrls,
      usefulResultUrls,
      filteredPages,
      source: "html",
      noiseFilteredCount: candidatePages.length - filteredPages.length
    };
  }

  async function fetchDirectBingRssResultUncached(item, context, config, baseUrl, perQueryResultLimit) {
    const searchUrl = buildDirectBingRssSearchUrl(item.query, baseUrl, { limit: perQueryResultLimit });
    const response = await fetchImpl(searchUrl, {
      headers: { ...directBingHeaders(), Accept: "application/rss+xml,application/xml,text/xml" },
      signal: context.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    const rawResultItems = extractBingRssResultItems(xml, searchUrl);
    const rawResultUrls = rawResultItems.map((result) => result.url);
    const usefulResultItems = rawResultItems.filter((result) => isUsefulPublicUrl(result.url));
    const usefulResultUrls = usefulResultItems.map((result) => result.url);
    const candidatePages = usefulResultItems.map((result) => searchPageFromResult(result, item, config, "BingRssFallback"));
    const acceptedPages = candidatePages.filter((page) => !isUsCompanyRadarSearchNoise(page));
    const filteredPages = acceptedPages.slice(0, perQueryResultLimit);
    return {
      searchUrl,
      rawResultUrls,
      usefulResultUrls,
      filteredPages,
      source: "rss",
      noiseFilteredCount: candidatePages.length - acceptedPages.length
    };
  }

  return {
    providerLabel: "BingDirect",
    supportsQueryCheckpoint: true,
    fetchConfiguredSearchResult: fetchDirectBingSearchResult,
    fetchConfiguredSearchPages: fetchDirectBingSearchPages,
    fetchDirectBingSearchResult,
    fetchDirectBingSearchPages,
    isSearchNoise: isUsCompanyRadarSearchNoise,
    shouldUseConfiguredSearch: shouldUseDirectBing,
    shouldUseDirectBing
  };
}

function createDirectBingNewsFetcher({ fetchImpl, resultLimit, shouldPropagateAbort }) {
  return async (subject = "", item = {}, context = {}, perQueryResultLimit = resultLimit, baseUrl = "") => {
    const searchUrl = buildDirectBingNewsSearchUrl(String(item.query || ""), baseUrl);
    try {
      const response = await fetchImpl(searchUrl, { headers: directBingHeaders(), signal: context.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      const resultItems = extractSearchResultItems(html, searchUrl);
      const rawUrls = extractRawHttpUrls(html);
      const usefulItems = resultItems.filter(result => isUsefulPublicUrl(result.url));
      const fallbackItems = usefulItems.length ? usefulItems
        : rawUrls.filter(isUsefulPublicUrl).map((url, index) => ({ url, title: "", searchSnippet: "", resultRank: index + 1 }));
      const publicNewsItems = fallbackItems.filter(result => !isNewsSearchChromeUrl(result.url));
      const filteredPages = publicNewsItems
        .map(result => searchPageFromResult(result, item, { scope: "us_company_radar" }, "BingNewsFallback"))
        .filter(page => !isUsCompanyRadarSearchNoise(page));
      const selectedPages = selectDiverseUsCompanyPages(filteredPages, perQueryResultLimit, subject);
      return { pages: selectedPages, rawUrlCount: rawUrls.length, usefulUrlCount: fallbackItems.length,
        noiseFilteredCount: fallbackItems.length - selectedPages.length };
    } catch (error) {
      if (shouldPropagateAbort(error, context)) throw error;
      return { pages: [], rawUrlCount: 0, usefulUrlCount: 0, noiseFilteredCount: 0,
        error: searchFailureMessage(error), failure: bingFailure(error, item, baseUrl, "news", 1) };
    }
  };
}

function isSearchAbort(error, context, isAbortError) {
  return isAbortError(error) || error?.name === "AbortError"
    || (context?.signal?.aborted && /abort/i.test(String(error?.message || "")));
}

function bingFailure(error, item, baseUrl, operation, pageNo) {
  return {
    code: "SEARCH_PROVIDER_PAGE_FAILED", provider: "BingDirect", operation: error?.searchOperation || operation, pageNo,
    query: item.query || "", queryKey: item.key || "", baseUrl: originLabel(baseUrl),
    message: searchFailureMessage(error), statusCode: searchFailureStatusCode(error),
    causeCode: String(error?.code || error?.cause?.code || "")
  };
}

function searchPageFromResult(result = {}, item = {}, config = {}, provider = "BingFallback") {
  return {
    url: result.url || "",
    title: result.title || result.url || "",
    scope: config?.scope || "",
    intent: `${provider}/${item.key}`,
    query: item.query,
    queryKey: item.key || "",
    section: item.section || "",
    researchGroup: item.researchGroup || item.section || item.key || "",
    searchSnippet: result.searchSnippet || "",
    resultRank: result.resultRank || null
  };
}

function isFundingSearchItem(item = {}) {
  const section = String(item.section || item.key || "").toLowerCase();
  return section.includes("funding") || section.includes("press") || section.includes("融资");
}

module.exports = {
  buildDirectBingNewsSearchUrl,
  buildDirectBingRssSearchUrl,
  buildDirectBingSearchUrl,
  createUsCompanySearchService,
  directBingBaseUrls,
  isFundingSearchItem,
  isNewsSearchChromeUrl,
  isUsCompanyRadarSearchNoise,
  normalizeDirectBingBaseUrl
};
