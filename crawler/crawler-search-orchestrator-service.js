const {
  configuredSearchProviderLabel,
  isCrawlerSearchProviderEnabled,
  shouldUseConfiguredSearchProvider,
  webSearchProviderLabel
} = require("./providers/search-provider-registry.js");
const { getEnabledStartupSites } = require("./startup-sites.js");
const {
  focusCompanySearchQueries,
  normalizeQueryItems,
  readPositiveInt,
  selectUniqueIntentQueries,
  throwIfSettledHasAbort
} = require("./crawler-utils.js");
const { observeExternalSearchBudget } = require("./external-search-budget.js");
const { normalizeExternalSearchHits } = require("./external-search-contract.js");
const {
  attachSearchQueryMetadata,
  findMatchingSearchQuery
} = require("./search-query-match-service.js");
const { createCrawlerSearchChannelService } = require("./crawler-search-channel-service.js");
const { partitionSearchChannelFailures, partitionPageAcquisitionFailures } = require("./search-provider-failover-policy.js");
const {
  createCrawlerSearchProviderQueryService,
  settleWithConcurrency
} = require("./crawler-search-provider-query-service.js");
const {
  createCompanyCandidatePageSelector
} = require("./company-candidate-page-selector-service.js");

function createCrawlerSearchOrchestratorService({
  audit, configuredSearchAdapter,
  defaultSearchTimeoutMs, getCrawlerConfig,
  getWebSearchConfig,
  maxHydratedPages,
  maxSearchQueries,
  minParsedTextLength,
  searchResultLimit,
  targetUsablePages,
  throwIfAborted,
  isAbortError,
  webSearchApiKey,
  deepSeekWebSearchProvider,
  startupSiteSearchService,
  searchProviderFailoverPolicy,
  candidateSelectionService,
  pageHydrationService, searchHintMatchesCompany,
  isUsableOrHintSourcePage, hasSearchHint,
  reportCrawlProgress
}) {
  const { crawlerSearchEnabled, isWebSearchEnabled } = createCrawlerSearchAvailability({
    configuredSearchAdapter,
    webSearchApiKey
  });
  const {
    createCrawlerProviders,
    fetchProvidersQueries,
    fetchWebSearchGenericQueries,
    fetchWebSearchQueries
  } = createCrawlerSearchProviderQueryService({
    defaultSearchTimeoutMs,
    searchResultLimit,
    throwIfAborted,
    isAbortError,
    webSearchApiKey,
    deepSeekWebSearchProvider,
    searchHintMatchesCompany,
    reportCrawlProgress
  });
  const selectCompanyCandidatePages = createCompanyCandidatePageSelector({
    fetchProvidersQueries,
    isAbortError,
    candidateSelectionService,
    searchResultLimit,
    targetUsablePages,
    throwIfAborted
  });
  const fetchConfiguredSearchProviderResult = createConfiguredSearchProviderReader({
    configuredSearchAdapter
  });
  const searchChannelService = createCrawlerSearchChannelService({
    failoverPolicy: searchProviderFailoverPolicy,
    fetchProvidersQueries,
    fetchWebSearchQueries,
    fetchWebSearchGenericQueries,
    fetchConfiguredSearchProviderResult,
    startupSiteSearchService,
    searchHintMatchesCompany
  });

  async function fetchCrawlerProvider(companyName, queries, context = {}) {
    const config = getCrawlerConfig();
    const webSearchConfig = getWebSearchConfig?.() || {};
    if (!crawlerSearchEnabled(config, webSearchConfig)) {
      const disabledProviders = createCrawlerProviders(config).map((provider) => provider.label);
      const disabledProviderLabel = disabledProviders[0] || config.provider || "SearchProvider";
      await audit.record("crawler.provider.disabled", { actor: "互联网搜索", companyName, provider: disabledProviderLabel });
      reportCrawlProgress(context, "互联网搜索接口已关闭，跳过公开资料检索。", disabledProviderLabel);
      return emptyConfiguredResult();
    }
    try {
      return await fetchCrawlerSearchProviders(config, companyName, queries, context);
    } catch (error) {
      if (isAbortError(error)) throw error;
      await audit.record("crawler.provider.failure", { actor: "搜索聚合", companyName, reason: error.message });
      return emptySearchResult();
    }
  }

  async function fetchCrawlerSearchProviders(config, companyName, queries, context = {}) {
    throwIfAborted(context.signal);
    const webSearchConfig = getWebSearchConfig?.() || {};
    const customSearchOnly = shouldUseConfiguredSearchProvider(configuredSearchAdapter, config);
    const crawlerProviders = customSearchOnly ? [] : createCrawlerProviders(config);
    const webSearchEnabled = isWebSearchEnabled(webSearchConfig);
    const enabledStartupSites = getEnabledStartupSites(config);
    const startupSiteEnabled = enabledStartupSites.length > 0;
    const selectedQueries = selectUniqueIntentQueries(
      focusCompanySearchQueries(companyName, queries),
      readPositiveInt(context.queryLimit, maxSearchQueries)
    );
    observeExternalSearchBudget(context, "queries", selectedQueries.length);
    const startupSiteQueries = startupSiteEnabled ? startupSiteSearchService.buildStartupSiteSearchQueries(companyName, selectedQueries) : [];
    const channelRun = await searchChannelService.runCompanyChannels({
      companyName,
      selectedQueries,
      context,
      config,
      crawlerProviders,
      customSearchOnly,
      configuredSearchProvider: configuredSearchProviderLabel(configuredSearchAdapter),
      webSearchEnabled,
      webSearchConfig,
      webSearchProvider: webSearchProviderLabel(webSearchConfig),
      startupSiteEnabled,
      startupSiteQueries,
      enabledStartupSites
    });
    const providerSettled = channelRun.byKey.crawler?.raw || [];
    const webSearchSettled = channelRun.byKey["web-search"]?.raw || [];
    const startupPages = channelRun.byKey["startup-sites"]?.pages || [];
    throwIfSettledHasAbort(providerSettled, context, isAbortError);
    throwIfSettledHasAbort(webSearchSettled, context, isAbortError);
    const selected = await selectCompanyCandidatePages({
      companyName,
      selectedQueries,
      providerSettled,
      configuredPages: channelRun.byKey.configured?.pages || [],
      startupPages,
      webSearchSettled,
      crawlerProviders,
      context,
      config
    });
    await notifySearchCandidatesDiscovered(context, selected.candidatePages);
    observeExternalSearchBudget(context, "candidateUrls", selected.candidatePages.length);
    selected.failures = Array.from(new Set([
      ...selected.failures,
      ...channelRun.failures.map((error) => error?.message || String(error || ""))
    ].filter(Boolean)));
    if (!selected.candidatePages.length && selected.failures.length) {
      await audit.record("crawler.provider.failure", {
        actor: "搜索聚合",
        companyName,
        reason: selected.failures.slice(0, 2).join(" | "),
        queries: selectedQueries.map((item) => item.key)
      });
      reportCrawlProgress(context, "搜索服务未返回可用搜索结果，继续使用上传资料。", selected.failures.slice(0, 2).join(" | "));
      return { urls: [], pages: [], text: "", sourceText: "", answer: "" };
    }
    const hydrated = await pageHydrationService.hydrateCrawlerPages(companyName, { pages: selected.candidatePages }, "搜索聚合", "", context);
    hydrated.pages = (hydrated.pages || []).filter(isUsableOrHintSourcePage).slice(0, Math.max(maxHydratedPages, targetUsablePages));
    const merged = pageHydrationService.mergeCrawlerResults([hydrated]);
    await audit.record("crawler.provider.success", {
      actor: "搜索聚合",
      companyName,
      urls: merged.urls.length,
      hydratedPages: merged.pages.filter((page) => String(page.rawText || "").trim().length >= minParsedTextLength).length,
      hintPages: merged.pages.filter((page) => hasSearchHint(page) && !String(page.rawText || "").trim()).length,
      queries: [...selectedQueries, ...selected.fallbackQueries, ...startupSiteQueries].map((item) => item.key),
      providers: channelRun.attemptedProviders,
      resultProviders: channelRun.resultProviders,
      failures: selected.failures.slice(0, 3)
    });
    return {
      ...merged,
      providers: channelRun.attemptedProviders,
      resultProviders: channelRun.resultProviders
    };
  }

  async function fetchConfiguredSearchWithProviders(subject, normalizedQueries, context, config, webSearchConfig) {
    const customSearchOnly = shouldUseConfiguredSearchProvider(configuredSearchAdapter, config);
    const crawlerProviders = customSearchOnly ? [] : createCrawlerProviders(config);
    const webSearchEnabled = isWebSearchEnabled(webSearchConfig);
    const enabledStartupSites = context.includeStartupSites === false
      ? []
      : getEnabledStartupSites(config);
    const startupSiteQueries = enabledStartupSites.length ? startupSiteSearchService.buildGenericStartupSiteSearchQueries(normalizedQueries) : [];
    const channelRun = await searchChannelService.runGenericChannels({
      subject,
      normalizedQueries,
      context,
      config,
      crawlerProviders,
      customSearchOnly,
      configuredSearchProvider: configuredSearchProviderLabel(configuredSearchAdapter),
      webSearchEnabled,
      webSearchConfig,
      webSearchProvider: webSearchProviderLabel(webSearchConfig),
      startupSiteQueries,
      enabledStartupSites
    });
    const failures = channelRun.failures.map((error) => error?.message || String(error || ""));
    const genericSearchContext = { ...context, rankByQueryRelevance: true };
    const selection = candidateSelectionService.select([
      ...(channelRun.byKey.crawler?.pages || []),
      ...(channelRun.byKey.configured?.pages || []),
      ...(channelRun.byKey["startup-sites"]?.pages || []),
      ...(channelRun.byKey["web-search"]?.pages || [])
    ], genericSearchContext);
    await candidateSelectionService.observe(selection, {
      subject,
      queries: normalizedQueries,
      context: genericSearchContext
    });
    const candidatePages = selection.pages;
    await notifySearchCandidatesDiscovered(context, candidatePages);
    observeExternalSearchBudget(context, "candidateUrls", candidatePages.length);
    const hydrated = await pageHydrationService.hydrateCrawlerPages(subject, { pages: candidatePages }, "搜索聚合", "", context, { strictCompanyMatch: false });
    const hydratedLimit = Math.max(readPositiveInt(context.maxHydratedPages, maxHydratedPages), readPositiveInt(context.targetUsablePages, targetUsablePages));
    const pages = (hydrated.pages || []).filter((page) => String(page.rawText || page.searchSummary || page.title || "").trim()).slice(0, hydratedLimit);
    const rawPages = pages.filter((page) => String(page.rawText || "").trim().length >= minParsedTextLength);
    const channelIssues = partitionSearchChannelFailures(channelRun, rawPages);
    const pageIssues = partitionPageAcquisitionFailures(hydrated.pages || [], rawPages);
    const sourceText = rawPages.map((page, index) => [`[F${index + 1}] ${page.title || page.url || "融资搜索来源"}`, `URL：${page.url || ""}`, `查询：${page.query || ""}`, page.rawText].filter(Boolean).join("\n")).join("\n\n");
    const providers = channelRun.attemptedProviders;
    const resultProviders = channelRun.resultProviders;
    await audit.record("crawler.configured_search.success", {
      actor: "搜索聚合",
      subject,
      urls: pages.filter((page) => page.url).length,
      hydratedPages: rawPages.length,
      hintPages: pages.length - rawPages.length,
      queries: [...normalizedQueries, ...startupSiteQueries].map((item) => item.key),
      providers,
      resultProviders,
      failures: failures.slice(0, 3)
    });
    return {
      urls: Array.from(new Set(pages.map((page) => page.url).filter(Boolean))),
      pages,
      text: sourceText,
      sourceText,
      providers,
      resultProviders,
      queryResumeSupported: typeof context.searchCheckpoint?.run === "function"
        && (!customSearchOnly || configuredSearchAdapter?.supportsQueryCheckpoint === true),
      providerFailures: [...channelIssues.providerFailures, ...pageIssues.providerFailures],
      providerWarnings: [...channelIssues.providerWarnings, ...pageIssues.providerWarnings]
    };
  }

  return {
    ...createSearchEntryPoints({
      audit,
      crawlerSearchEnabled,
      fetchConfiguredSearchWithProviders,
      fetchCrawlerSearchProviders,
      getCrawlerConfig,
      getWebSearchConfig,
      maxSearchQueries,
      minParsedTextLength,
      throwIfAborted
    }),
    fetchCrawlerProvider
  };
}

async function notifySearchCandidatesDiscovered(context = {}, pages = []) {
  if (typeof context.onSearchCandidatesDiscovered !== "function" || !pages.length) return;
  await context.onSearchCandidatesDiscovered(pages);
}

function createConfiguredSearchProviderReader({ configuredSearchAdapter } = {}) {
  return async function fetchConfiguredSearchProviderResult(subject, queries, context = {}, config = {}) {
    observeExternalSearchBudget(context, "providerCalls");
    observeExternalSearchBudget(context, "searchPages");
    try {
      if (typeof configuredSearchAdapter?.fetchConfiguredSearchResult === "function") {
        const result = await configuredSearchAdapter.fetchConfiguredSearchResult(subject, queries, context, config);
        if (result) {
          observeExternalSearchBudget(context, "recalledHits", result.pages?.length || 0);
          return {
            ...result,
            pages: normalizeConfiguredSearchHits(
              result.pages || [],
              queries,
              configuredSearchProviderLabel(configuredSearchAdapter)
            )
          };
        }
      }
      if (typeof configuredSearchAdapter?.fetchConfiguredSearchPages === "function") {
        const pages = await configuredSearchAdapter.fetchConfiguredSearchPages(subject, queries, context, config);
        observeExternalSearchBudget(context, "recalledHits", pages?.length || 0);
        return {
          pages: normalizeConfiguredSearchHits(
            pages || [],
            queries,
            configuredSearchProviderLabel(configuredSearchAdapter)
          ),
          failures: []
        };
      }
      return { pages: [], failures: [] };
    } catch (error) {
      observeExternalSearchBudget(context, "providerFailures");
      throw error;
    }
  };
}

function normalizeConfiguredSearchHits(pages = [], queries = [], provider = "") {
  return (pages || []).map((page, index) => {
    const queryItem = findMatchingSearchQuery(page, queries)
      || (queries.length === 1 ? queries[0] : {});
    return normalizeExternalSearchHits([page], {
      queryItem,
      provider,
      rank: page?.resultRank || page?.rank || index + 1
    })[0];
  });
}

function createCrawlerSearchAvailability({
  configuredSearchAdapter,
  webSearchApiKey
}) {
  function isWebSearchEnabled(config = {}) {
    return String(config.enabled || "") !== "0" && Boolean(webSearchApiKey(config));
  }

  function crawlerSearchEnabled(config = {}, webSearchConfig = {}) {
    const hasStartupSite = getEnabledStartupSites(config).length > 0;
    const hasConfiguredSearchProvider = shouldUseConfiguredSearchProvider(configuredSearchAdapter, config);
    return String(config.enabled || "1") !== "0"
      && (isCrawlerSearchProviderEnabled(config) || hasConfiguredSearchProvider || hasStartupSite || isWebSearchEnabled(webSearchConfig));
  }

  return { crawlerSearchEnabled, isWebSearchEnabled };
}

function createSearchEntryPoints({
  audit,
  crawlerSearchEnabled,
  fetchConfiguredSearchWithProviders,
  fetchCrawlerSearchProviders,
  getCrawlerConfig,
  getWebSearchConfig,
  maxSearchQueries,
  minParsedTextLength,
  throwIfAborted
}) {
  async function fetchCompanyInfoByQueries(companyName, queryItems, context = {}) {
    throwIfAborted(context.signal);
    const normalizedQueries = normalizeQueryItems(queryItems, "补充检索", 12, 5);
    if (!companyName || !normalizedQueries.length) return emptySearchResult();
    const config = getCrawlerConfig();
    const webSearchConfig = getWebSearchConfig?.() || {};
    if (!crawlerSearchEnabled(config, webSearchConfig)) {
      await audit.record("research.search.disabled", {
        actor: "Research Agent",
        companyName,
        queries: normalizedQueries.map((item) => item.query)
      });
      return emptySearchResult();
    }
    const result = await fetchCrawlerSearchProviders(config, companyName, normalizedQueries, { ...context, queryLimit: normalizedQueries.length });
    const pages = (result.pages || []).map((page) => (
      attachSearchQueryMetadata(page, normalizedQueries)
    ));
    const rawPages = pages.filter((page) => String(page.rawText || "").trim().length >= minParsedTextLength);
    await audit.record("research.search", {
      actor: "Research Agent",
      companyName,
      queries: normalizedQueries.map((item) => ({ section: item.section || item.key, query: item.query })),
      candidatePages: pages.length,
      hydratedPages: rawPages.length
    });
    return {
      ...result,
      pages,
      urls: Array.from(new Set(pages.map((page) => page.url).filter(Boolean))),
      text: rawPages.map((page, index) => `[R${index + 1}] ${page.title || page.url || "补充网页来源"}\n目标栏目：${page.section || "补充资料"}\n${page.rawText}`).join("\n\n")
    };
  }

  async function fetchConfiguredSearchInfo(subject, queryItems, context = {}) {
    throwIfAborted(context.signal);
    const limit = Math.max(1, readPositiveInt(context.queryLimit, maxSearchQueries));
    const normalizedQueries = normalizeQueryItems(queryItems, "检索", limit, 1, { preferSectionKey: context.preferSectionKey !== false });
    if (!normalizedQueries.length) return emptyConfiguredResult();
    const config = getCrawlerConfig();
    const webSearchConfig = getWebSearchConfig?.() || {};
    if (!crawlerSearchEnabled(config, webSearchConfig)) {
      await audit.record("crawler.configured_search.disabled", {
        actor: "搜索聚合",
        subject,
        queries: normalizedQueries.map((item) => item.query)
      });
      return emptyConfiguredResult();
    }
    observeExternalSearchBudget(context, "queries", normalizedQueries.length);
    return fetchConfiguredSearchWithProviders(subject, normalizedQueries, context, config, webSearchConfig);
  }

  return { fetchCompanyInfoByQueries, fetchConfiguredSearchInfo };
}

function emptySearchResult() {
  return { urls: [], pages: [], text: "" };
}

function emptyConfiguredResult() {
  return { urls: [], pages: [], text: "", sourceText: "", providers: [], resultProviders: [] };
}

module.exports = { createCrawlerSearchOrchestratorService, settleWithConcurrency };
