"use strict";

const { normalizeExternalSearchQueries } = require("./external-search-contract.js");
const {
  buildCompanySearchQueries,
  readPositiveInt
} = require("./crawler-utils.js");

function createCrawlerResearchEntryPoints({
  audit,
  builtinCompanySearchService,
  companyMatcher,
  companySearchIntents,
  companyResearchQueryPolicyService,
  crawlerRuntimeConfig,
  externalSearchObservation,
  maxSearchQueries,
  pageHydrationService,
  searchOrchestrator,
  searchResultLimit,
  statusService,
  targetUsablePages,
  throwIfAborted,
  webPageCacheService
}) {
  async function fetchCompanyPublicInfo(companyName, context = {}) {
    const initialQueries = companyResearchQueryPolicyService?.buildInitialQueries
      ? companyResearchQueryPolicyService.buildInitialQueries(
          companyName,
          companySearchIntents,
          context.companyIdentityContext || {}
        )
      : buildCompanySearchQueries(companyName, companySearchIntents);
    const queries = normalizeExternalSearchQueries(
      initialQueries,
      { fallbackKey: "公司公开资料", limit: 18 }
    );
    return externalSearchObservation.run({
      scope: "company_public_info",
      subject: companyName,
      queries,
      context
    }, (observedContext) => fetchCompanyPublicInfoUnobserved(companyName, queries, observedContext));
  }

  async function fetchCompanyPublicInfoUnobserved(companyName, queries, context) {
    throwIfAborted(context.signal);
    const corpusResult = await fetchReusableCorpus(companyName, queries, context, true);
    if (hasEnoughPages(corpusResult, context, queries)) {
      await recordCorpusReuse(companyName, corpusResult, true);
      return corpusResult;
    }
    statusService.reportCrawlProgress(
      context,
      `正在搜索「${companyName}」公开资料`,
      queries.slice(0, maxSearchQueries).map((item) => item.query).join("；")
    );
    const providerResult = await searchOrchestrator.fetchCrawlerProvider(companyName, queries, context);
    const mergedProviderResult = mergeCorpusResult(corpusResult, providerResult);
    if ((mergedProviderResult.pages || []).some((page) => companyMatcher.isUsableSourcePage(page))) {
      if (corpusResult.pages.length) await recordCorpusReuse(companyName, corpusResult, false);
      return mergedProviderResult;
    }
    if (!isBuiltinCrawlAllowed(crawlerRuntimeConfig)) {
      await audit.record("company.auto_fetch", {
        actor: "互联网搜索",
        companyName,
        searchedUrls: 0,
        candidateUrls: mergedProviderResult.pages?.length || 0,
        fetchedUrls: 0,
        mode: "search-only",
        queries: queries.map((item) => item.key)
      });
      return mergedProviderResult.pages?.length
        ? mergedProviderResult
        : { urls: [], pages: [], text: "" };
    }
    return builtinCompanySearchService.fetch(companyName, queries, mergedProviderResult, context);
  }

  async function fetchCompanyInfoByQueries(companyName, queryItems, context = {}) {
    return externalSearchObservation.run({
      scope: "company_research",
      subject: companyName,
      queries: queryItems,
      context
    }, async (observedContext) => {
      const corpusResult = await fetchReusableCorpus(companyName, queryItems, observedContext, true);
      if (hasEnoughPages(corpusResult, observedContext, queryItems)) {
        await recordCorpusReuse(companyName, corpusResult, true);
        return corpusResult;
      }
      const external = await searchOrchestrator.fetchCompanyInfoByQueries(
        companyName,
        queryItems,
        observedContext
      );
      if (corpusResult.pages.length) await recordCorpusReuse(companyName, corpusResult, false);
      return mergeCorpusResult(corpusResult, external);
    });
  }

  async function fetchConfiguredSearchInfo(subject, queryItems, context = {}) {
    return externalSearchObservation.run({
      scope: "configured_search",
      subject,
      queries: queryItems,
      context
    }, async (observedContext) => {
      const corpusResult = await fetchReusableCorpus(subject, queryItems, observedContext, false);
      if (hasEnoughPages(corpusResult, observedContext, queryItems)) {
        await recordCorpusReuse(subject, corpusResult, true);
        return { ...corpusResult, providers: [], resultProviders: [] };
      }
      const external = await searchOrchestrator.fetchConfiguredSearchInfo(
        subject,
        queryItems,
        observedContext
      );
      if (corpusResult.pages.length) await recordCorpusReuse(subject, corpusResult, false);
      return mergeCorpusResult(corpusResult, external);
    });
  }

  async function fetchReusableCorpus(subject, queryItems, context, strictCompanyMatch) {
    if (!webPageCacheService?.search) return { urls: [], pages: [], text: "", sourceText: "" };
    const pages = [];
    const queryLimit = readPositiveInt(context.queryLimit, maxSearchQueries);
    for (const item of (queryItems || []).slice(0, queryLimit)) {
      throwIfAborted(context.signal);
      const hits = await Promise.resolve(webPageCacheService.search(item.query || subject, {
        limit: readPositiveInt(context.searchResultLimit, searchResultLimit)
      })).catch(() => []);
      for (const hit of hits || []) {
        const page = {
          ...hit,
          rawText: hit.text || "",
          rawMarkdown: hit.rawMarkdown || hit.text || "",
          fullText: true,
          queryId: item.queryId || item.id || "",
          queryIds: [item.queryId || item.id || ""].filter(Boolean),
          queryKey: item.key || "",
          queryKeys: [item.key || ""].filter(Boolean),
          researchGroup: item.researchGroup || item.group || item.section || item.key || "",
          intendedFields: item.intendedFields || item.fields || item.field || item.section || [],
          section: item.section || "",
          intent: `WebPageCorpus/${item.key || "reuse"}`,
          query: item.query || subject,
          crawledAt: hit.fetchedAt || new Date().toISOString()
        };
        if (!strictCompanyMatch || companyMatcher.pageMatchesCompany(page, subject)) pages.push(page);
      }
    }
    return pageHydrationService.mergeCrawlerResults([{ pages }]);
  }

  function hasEnoughPages(result, context, queryItems = []) {
    const target = readPositiveInt(context.targetUsablePages, targetUsablePages);
    const usablePages = (result.pages || []).filter((page) => companyMatcher.isUsableSourcePage(page));
    if (usablePages.length < target) return false;
    const intendedFields = uniqueStrings(
      queryItems.flatMap((item) => item?.intendedFields || item?.fields || item?.field || [])
    );
    if (!intendedFields.length) return true;
    const coveredFields = new Set(
      usablePages.flatMap((page) => page?.intendedFields || page?.fields || page?.field || [])
    );
    return intendedFields.every((field) => coveredFields.has(field));
  }

  function mergeCorpusResult(corpusResult, externalResult) {
    if (!corpusResult.pages?.length) return externalResult;
    return {
      ...externalResult,
      ...pageHydrationService.mergeCrawlerResults([corpusResult, externalResult])
    };
  }

  async function recordCorpusReuse(subject, result, complete) {
    await audit.record("crawler.web_page_corpus.reused", {
      actor: "网页语料复用",
      subject,
      pages: result.pages?.length || 0,
      urls: result.urls?.length || 0,
      externalSearchSkipped: complete
    });
  }

  return {
    fetchCompanyInfoByQueries,
    fetchCompanyPublicInfo,
    fetchConfiguredSearchInfo
  };
}

function readCrawlerRuntimeConfig(crawlerRuntimeConfig) {
  if (typeof crawlerRuntimeConfig === "function") return crawlerRuntimeConfig() || {};
  return crawlerRuntimeConfig || {};
}

function isBuiltinCrawlAllowed(crawlerRuntimeConfig) {
  const runtime = readCrawlerRuntimeConfig(crawlerRuntimeConfig);
  return runtime.allowBuiltinCrawl === true || String(runtime.allowBuiltinCrawl || "") === "1";
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

module.exports = { createCrawlerResearchEntryPoints };
