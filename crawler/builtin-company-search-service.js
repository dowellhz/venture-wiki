"use strict";

const {
  extractSearchResultUrls,
  buildCompanyCandidateUrls,
  isUsefulPublicUrl
} = require("./url-utils.js");
const {
  dedupeCandidateUrls,
  dedupePages,
  filterExcludedSearchPages
} = require("./crawler-utils.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");
const { normalizeExternalSearchHit } = require("./external-search-contract.js");

function createBuiltinCompanySearchService({
  audit,
  companyMatcher,
  pageFetcher,
  maxCandidatePages,
  minParsedTextLength,
  targetUsablePages,
  reportCrawlProgress,
  fetchImpl = (...args) => globalThis.fetch(...args)
} = {}) {
  async function fetch(companyName, queries, providerResult, context = {}) {
    const candidates = await fetchSearchCandidates(companyName, queries, context);
    candidates.push(...buildCompanyCandidateUrls(companyName).map((url) => ({
      url,
      intent: "候选"
    })));
    const dedupedCandidates = dedupeCandidateUrls([
      ...(providerResult.pages || []).map((page) => ({
        url: page.url,
        intent: page.intent || "互联网搜索",
        page
      })),
      ...candidates
    ]).filter((item) => isUsefulPublicUrl(item.url));
    const filteredCandidates = filterExcludedSearchPages(dedupedCandidates, [
      ...(context.excludedUrls || []),
      ...(context.currentRunUrls || [])
    ]);
    observeExternalSearchBudget(context, "excludedUrls", filteredCandidates.excludedCount);
    const uniqueUrls = filteredCandidates.pages.slice(0, Math.max(maxCandidatePages, 6));
    observeExternalSearchBudget(context, "candidateUrls", uniqueUrls.length);
    const pages = await hydrateCandidates(companyName, uniqueUrls, context);
    return buildResult(companyName, queries, providerResult, uniqueUrls, pages);
  }

  async function fetchSearchCandidates(companyName, queries, context) {
    const candidates = [];
    const searchUrls = queries.flatMap((item) => [
      {
        ...item,
        intent: item.key,
        url: `https://www.bing.com/search?q=${encodeURIComponent(item.query)}`
      },
      {
        ...item,
        intent: item.key,
        url: `https://duckduckgo.com/html/?q=${encodeURIComponent(item.query)}`
      }
    ]);
    for (const search of searchUrls) {
      try {
        reportCrawlProgress(context, `正在打开搜索页：${search.intent}`, search.url);
        observeExternalSearchBudget(context, "providerCalls");
        observeExternalSearchBudget(context, "searchPages");
        const response = await fetchImpl(search.url, {
          headers: { "User-Agent": "EnterpriseWiki/0.1" }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const found = extractSearchResultUrls(await response.text()).map((url) => ({
          url,
          intent: search.intent,
          queryId: search.queryId,
          query: search.query,
          researchGroup: search.researchGroup,
          intendedFields: search.intendedFields,
          language: search.language,
          providerRoute: search.providerRoute
        }));
        observeExternalSearchBudget(context, "recalledHits", found.length);
        candidates.push(...found);
        if (candidates.length >= 18) break;
      } catch (error) {
        observeExternalSearchBudget(context, "providerFailures");
        await audit.record("company.search.failure", {
          actor: "互联网自动补全",
          companyName,
          url: search.url,
          reason: error.message
        });
      }
    }
    return candidates;
  }

  async function hydrateCandidates(companyName, uniqueUrls, context) {
    const pages = [];
    for (const candidate of uniqueUrls.slice(0, maxCandidatePages)) {
      reportCrawlProgress(context, "正在抓取候选网页", candidate.url);
      observeExternalSearchBudget(context, "hydrationAttempts");
      const page = await pageFetcher.fetchPublicPage(candidate.url, context);
      if (page.text && companyMatcher.pageMatchesCompany(page, companyName)) {
        observeExternalSearchBudget(context, "hydratedPages");
        observeExternalSearchBudget(
          context,
          "fetchedBytes",
          Buffer.byteLength(String(page.text || ""), "utf8")
        );
        pages.push({
          ...page,
          intent: candidate.intent,
          queryId: candidate.queryId || candidate.page?.queryId || "",
          query: candidate.query || candidate.page?.query || "",
          researchGroup: candidate.researchGroup || candidate.page?.researchGroup || "",
          intendedFields: candidate.intendedFields || candidate.page?.intendedFields || [],
          language: candidate.language || candidate.page?.language || "",
          providerRoute: candidate.providerRoute || candidate.page?.providerRoute || ""
        });
      } else {
        observeExternalSearchBudget(context, "fetchFailures");
      }
      if (pages.length >= targetUsablePages) break;
    }
    return pages;
  }

  async function buildResult(companyName, queries, providerResult, uniqueUrls, pages) {
    const hydratedPages = [
      ...(providerResult.pages || []),
      ...pages.map(toHydratedPage)
    ];
    const uniquePages = dedupePages(hydratedPages);
    const rawPages = uniquePages.filter((page) => (
      String(page.rawText || "").trim().length >= minParsedTextLength
    ));
    await audit.record("company.auto_fetch", {
      actor: "互联网自动补全",
      companyName,
      searchedUrls: queries.length * 2,
      candidateUrls: uniqueUrls.length,
      fetchedUrls: rawPages.length,
      queries: queries.map((item) => item.key)
    });
    return {
      urls: Array.from(new Set(uniquePages.map((page) => page.url).filter(Boolean))),
      pages: uniquePages,
      text: rawPages.map((page) => (
        `来源：${page.url}\n标题：${page.title || ""}\n正文：${page.rawText}`
      )).join("\n\n")
    };
  }

  return { fetch };
}

function toHydratedPage(page) {
  return normalizeExternalSearchHit({
    url: page.url,
    title: page.title,
    intent: page.intent || "内置抓取",
    queryId: page.queryId,
    query: page.query,
    researchGroup: page.researchGroup,
    intendedFields: page.intendedFields,
    language: page.language,
    providerRoute: page.providerRoute,
    crawledAt: new Date().toISOString(),
    rawText: page.text,
    rawMarkdown: page.rawMarkdown || page.text,
    extractionEngine: page.extractionEngine || "html-to-text",
    extractionQuality: page.extractionQuality || 0,
    extractionCandidates: page.extractionCandidates || []
  }, { provider: "Builtin Crawl" });
}

module.exports = { createBuiltinCompanySearchService };
