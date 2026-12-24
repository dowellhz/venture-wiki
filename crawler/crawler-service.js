const {
  isConfiguredSearchNoise,
  normalizeConfiguredSearchProvider,
  webSearchApiKey: readWebSearchApiKey
} = require("./providers/search-provider-registry.js");
const { createCompanyMatcher } = require("./company-match.js");
const { createBuiltinCompanySearchService } = require("./builtin-company-search-service.js");
const { createPublicPageFetcher } = require("./public-page-fetcher.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createCrawlerPageHydrationRuntime } = require("./crawler-page-hydration-runtime.js");
const { createCrawlerSearchOrchestratorService } = require("./crawler-search-orchestrator-service.js");
const {
  createExternalSearchCandidateSelectionService
} = require("./external-search-candidate-selection-service.js");
const {
  createExternalSearchShadowRerankService
} = require("./external-search-shadow-rerank-service.js");
const { createCrawlerResearchEntryPoints } = require("./crawler-research-entry-points.js");
const { createExternalSearchBudget } = require("./external-search-budget.js");
const { createExternalSearchObservationService } = require("./external-search-observation-service.js");
const { createSearchSummaryMaterialBuilder } = require("./crawler-search-summary-material.js");
const { createCrawlerSearchStatusService } = require("./crawler-search-status-service.js");
const { createDeepSeekWebSearchProvider } = require("./deepseek-web-search-provider.js");
const {
  buildBlockedPageFallbackQuery,
  createPageAccessFallbackService
} = require("./page-access-fallback-service.js");
const { createSearchProviderFailoverPolicy } = require("./search-provider-failover-policy.js");
const { createSafePublicHttpClient } = require("./safe-public-http-client.js");
const { createPublicPageHostLimiter } = require("./public-page-host-limiter.js");
const { createStartupSiteSearchService } = require("./startup-site-search-service.js");
const { createPublicUrlPolicy } = require("../shared/public-url-policy.js");
const {
  buildCompanyNameVariants,
  readPositiveInt
} = require("./crawler-utils.js");
const {
  createCompanyResearchQueryPolicyService
} = require("../company/research/company-research-query-policy-service.js");

function createCrawlerService({
  companySearchIntents,
  minParsedTextLength,
  defaultSearchTimeoutMs,
  noEvidenceText,
  cleanPublicPageText,
  webContentExtractor,
  webPageCacheService = null,
  pageContentQualityService = null,
  pageContentAiAuditService = null,
  publicHttpClient = null,
  publicPageHostLimiter = null,
  resolvePublicHostname = null,
  searchLimits = {},
  appendAuditEvent,
  getCrawlerConfig,
  getWebSearchConfig = null,
  crawlerRuntimeConfig = {},
  configuredSearchProvider = null,
  rerankerService = null,
  companyResearchQueryPolicyService = createCompanyResearchQueryPolicyService(),
  externalSearchBudgetFactory = createExternalSearchBudget,
  throwIfAborted,
  isAbortError,
  signalWithTimeout
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const initialRuntimeConfig = readCrawlerRuntimeConfig(crawlerRuntimeConfig);
  const runtimeSearchLimits = initialRuntimeConfig.searchLimits || {};
  const maxSearchQueries = readPositiveInt(searchLimits.maxSearchQueries, 3);
  const maxCandidatePages = readPositiveInt(searchLimits.maxCandidatePages, 6);
  const maxHydratedPages = readPositiveInt(searchLimits.maxHydratedPages, 6);
  const targetUsablePages = readPositiveInt(searchLimits.targetUsablePages, 3);
  const pageFetchTimeoutMs = readPositiveInt(searchLimits.pageFetchTimeoutMs, 12000);
  const maxPageHtmlChars = readPositiveInt(searchLimits.maxPageHtmlChars || runtimeSearchLimits.maxPageHtmlChars, 800000);
  const pageFetchMaxAttempts = readPositiveInt(searchLimits.pageFetchMaxAttempts || runtimeSearchLimits.pageFetchMaxAttempts, 3);
  const pageFetchRetryDelayMs = readPositiveInt(searchLimits.pageFetchRetryDelayMs || runtimeSearchLimits.pageFetchRetryDelayMs, 1000);
  const pageFailureCacheTtlMs = readPositiveInt(searchLimits.pageFailureCacheTtlMs || runtimeSearchLimits.pageFailureCacheTtlMs, 15 * 60 * 1000);
  const pageHostMaxConcurrency = readPositiveInt(
    searchLimits.pageHostMaxConcurrency || runtimeSearchLimits.pageHostMaxConcurrency,
    2
  );
  const pageHostMinStartIntervalMs = readNonNegativeInt(
    searchLimits.pageHostMinStartIntervalMs ?? runtimeSearchLimits.pageHostMinStartIntervalMs,
    250
  );
  const pageHostAcquireTimeoutMs = readPositiveInt(
    searchLimits.pageHostAcquireTimeoutMs || runtimeSearchLimits.pageHostAcquireTimeoutMs,
    15000
  );
  const searchResultLimit = readPositiveInt(searchLimits.searchResultLimit, 4);
  const startupSiteSearchQueryLimit = readPositiveInt(searchLimits.startupSiteSearchQueryLimit, 2);
  const companyResearchQueryBudget = readPositiveInt(searchLimits.companyResearchQueryBudget, 5);
  const configuredSearchAdapter = normalizeConfiguredSearchProvider(configuredSearchProvider);
  const shadowRerankService = createExternalSearchShadowRerankService({
    audit,
    rerankerService,
    enabled: searchLimits.shadowRerankEnabled !== false,
    timeoutMs: readPositiveInt(searchLimits.shadowRerankTimeoutMs, 5000)
  });
  const candidateSelectionService = createExternalSearchCandidateSelectionService({
    configuredSearchAdapter,
    isSearchNoise: isConfiguredSearchNoise,
    maxCandidatePages,
    shadowRerankService
  });
  const externalSearchObservation = createCrawlerExternalSearchObservation({
    audit,
    companyResearchQueryBudget,
    externalSearchBudgetFactory,
    maxCandidatePages,
    maxHydratedPages,
    maxSearchQueries,
    searchLimits
  });
  const companyMatcher = createCompanyMatcher({ buildCompanyNameVariants, minParsedTextLength });
  const statusService = createCrawlerSearchStatusService();
  const safePublicHttpClient = publicHttpClient || createSafePublicHttpClient({
    urlPolicy: createPublicUrlPolicy({
      ...(typeof resolvePublicHostname === "function"
        ? { resolveHostname: resolvePublicHostname }
        : {})
    })
  });
  const hostLimiter = publicPageHostLimiter || createPublicPageHostLimiter({
    maxConcurrentPerHost: pageHostMaxConcurrency,
    minStartIntervalMs: pageHostMinStartIntervalMs,
    acquireTimeoutMs: pageHostAcquireTimeoutMs
  });
  const publicPageFetcher = createPublicPageFetcher({
    minParsedTextLength,
    cleanPublicPageText,
    webContentExtractor,
    appendAuditEvent,
    throwIfAborted,
    isAbortError,
    signalWithTimeout,
    pageFetchTimeoutMs,
    pageFetchMaxAttempts,
    pageFetchRetryDelayMs,
    pageFailureCacheTtlMs,
    pageCacheService: webPageCacheService,
    pageContentQualityService,
    pageContentAiAuditService,
    publicHttpClient: safePublicHttpClient,
    publicPageHostLimiter: hostLimiter,
    maxPageHtmlChars,
    reportCrawlProgress: statusService.reportCrawlProgress
  });
  const matcherDeps = {
    pageMatchesCompany: companyMatcher.pageMatchesCompany,
    searchHintMatchesCompany: companyMatcher.searchHintMatchesCompany,
    isUsableSourcePage: companyMatcher.isUsableSourcePage,
    hasSearchHint: companyMatcher.hasSearchHint
  };
  const startupSiteSearchService = createStartupSiteSearchService({
    audit,
    defaultSearchTimeoutMs,
    isAbortError,
    maxCandidatePages,
    searchResultLimit,
    signalWithTimeout,
    startupSiteSearchQueryLimit,
    throwIfAborted,
    buildCompanyNameVariants,
    searchHintMatchesCompany: companyMatcher.searchHintMatchesCompany,
    reportCrawlProgress: statusService.reportCrawlProgress,
    formatSearchFailureReason: statusService.formatSearchFailureReason,
    formatSearchStatusDetail: statusService.formatSearchStatusDetail,
    recordStartupSiteSearchStatus: statusService.recordStartupSiteSearchStatus
  });
  const webSearchApiKey = (config = {}) => readWebSearchApiKey(config, readCrawlerRuntimeConfig(crawlerRuntimeConfig));
  const deepSeekWebSearchProvider = createDeepSeekWebSearchProvider({
    appendAuditEvent,
    defaultSearchTimeoutMs,
    resultLimit: searchResultLimit,
    signalWithTimeout,
    throwIfAborted,
    webSearchApiKey,
    searchHintMatchesCompany: companyMatcher.searchHintMatchesCompany
  });
  const pageAccessFallbackService = createPageAccessFallbackService({
    fetchPrimaryPage: publicPageFetcher.fetchPublicPage,
    canSearchAlternatives: () => {
      const config = getWebSearchConfig?.() || {};
      return isDeepSeekWebSearchAvailable(config, webSearchApiKey);
    },
    searchAlternativePages: async ({ url, page, context }) => {
      const config = getWebSearchConfig?.() || {};
      const subject = fallbackSearchSubject(url, page, context);
      const query = buildBlockedPageFallbackQuery({ url, page, context });
      const settled = await deepSeekWebSearchProvider.fetchWebSearchGenericQueries(config, subject, [{
        key: "access-fallback",
        section: "替代来源",
        query
      }], context);
      const rejected = settled.find((item) => item.status === "rejected");
      const pages = settled
        .filter((item) => item.status === "fulfilled")
        .flatMap((item) => item.value?.pages || []);
      if (!pages.length && rejected) throw rejected.reason;
      return pages;
    },
    appendAuditEvent,
    minParsedTextLength,
    maxAlternativePages: Math.min(3, searchResultLimit),
    fallbackCacheTtlMs: pageFailureCacheTtlMs
  });
  const fallbackAwarePublicPageFetcher = {
    ...publicPageFetcher,
    fetchPublicPage: pageAccessFallbackService.fetchPublicPage
  };
  const pageHydrationService = createCrawlerPageHydrationRuntime({
    safePublicHttpClient, webPageCacheService, appendAuditEvent,
    maxHydratedPages, minParsedTextLength, publicPageFetcher: fallbackAwarePublicPageFetcher,
    targetUsablePages, throwIfAborted, ...matcherDeps
  });
  const searchProviderFailoverPolicy = createSearchProviderFailoverPolicy({
    audit,
    isAbortError
  });
  const searchOrchestrator = createCrawlerSearchOrchestratorService({
    audit,
    configuredSearchAdapter,
    defaultSearchTimeoutMs,
    getCrawlerConfig,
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
    pageHydrationService,
    searchHintMatchesCompany: companyMatcher.searchHintMatchesCompany,
    isUsableOrHintSourcePage: companyMatcher.isUsableOrHintSourcePage,
    hasSearchHint: companyMatcher.hasSearchHint,
    reportCrawlProgress: statusService.reportCrawlProgress
  });
  const builtinCompanySearchService = createBuiltinCompanySearchService({
    audit,
    companyMatcher,
    pageFetcher: fallbackAwarePublicPageFetcher,
    maxCandidatePages,
    minParsedTextLength,
    targetUsablePages,
    reportCrawlProgress: statusService.reportCrawlProgress
  });
  const buildSearchSummaryMaterialText = createSearchSummaryMaterialBuilder({
    hasSearchHint: companyMatcher.hasSearchHint,
    noEvidenceText
  });
  const researchEntryPoints = createCrawlerResearchEntryPoints({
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
  });

  return {
    fetchPublicPage: fallbackAwarePublicPageFetcher.fetchPublicPage,
    ...researchEntryPoints,
    getStartupSiteSearchStatuses: statusService.getStartupSiteSearchStatuses,
    buildSearchSummaryMaterialText,
    isNoisyPublicText: publicPageFetcher.isNoisyPublicText
  };
}

function createCrawlerExternalSearchObservation({
  audit,
  companyResearchQueryBudget,
  externalSearchBudgetFactory,
  maxCandidatePages,
  maxHydratedPages,
  maxSearchQueries,
  searchLimits
}) {
  return createExternalSearchObservationService({
    audit,
    createBudget: externalSearchBudgetFactory,
    limits: {
      queries: maxSearchQueries,
      providerCalls: maxSearchQueries * 4,
      searchPages: maxSearchQueries * 4,
      candidateUrls: maxCandidatePages,
      hydrationAttempts: maxHydratedPages,
      hydratedPages: maxHydratedPages,
      fetchedBytes: maxHydratedPages * 8000,
      providerFailures: 3,
      ...(searchLimits.observationBudget || {})
    },
    limitsByScope: {
      company_research: {
        queries: companyResearchQueryBudget,
        providerCalls: companyResearchQueryBudget * 4,
        searchPages: companyResearchQueryBudget * 4
      },
      ...(searchLimits.observationBudgets || {})
    }
  });
}

function isDeepSeekWebSearchAvailable(config = {}, webSearchApiKey) {
  return String(config.enabled || "") !== "0"
    && String(config.provider || "deepseek").trim().toLowerCase() === "deepseek"
    && Boolean(webSearchApiKey(config));
}

function fallbackSearchSubject(url, page = {}, context = {}) {
  const explicit = context.fallbackSubject
    || context.subject
    || context.companyName
    || context.entryTitle
    || page.title;
  if (String(explicit || "").trim()) return String(explicit).trim();
  try {
    return new URL(String(url || "")).hostname;
  } catch {
    return "被拒绝访问的网页";
  }
}

function readCrawlerRuntimeConfig(crawlerRuntimeConfig) {
  if (typeof crawlerRuntimeConfig === "function") return crawlerRuntimeConfig() || {};
  return crawlerRuntimeConfig || {};
}

function readNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

module.exports = { createCrawlerService };
