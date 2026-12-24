"use strict";

const path = require("node:path");
const { createStructuredJsonModelService } = require("../ai/public.js");
const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");
const { COMPANY_SEARCH_INTENTS } = require("../shared/shared-config.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { createCrawlerPageRuntime } = require("./crawler-page-runtime.js");
const { createCrawlerService } = require("./crawler-service.js");
const { readPositiveInt } = require("./crawler-utils.js");

function createCnFinancingRadarSearchPort({
  crawlerRuntimeConfig,
  rootDir,
  appendAuditEvent,
  webPageCorpusStore,
  getRuntimeEnvValue = () => "",
  getCrawlerConfig,
  getModelConfig,
  getWebSearchConfig,
  providerFactory = null,
  structuredJsonModelService = null,
  signalWithTimeout,
  throwIfAborted,
  isAbortError,
  minParsedTextLength = 20,
  defaults = {}
} = {}) {
  let providerPromise = null;

  async function search(subject, queries, context = {}) {
    const provider = await loadProvider();
    return provider.fetchConfiguredSearchInfo(subject, queries, context);
  }

  async function searchCompany(subject, queries, context = {}) {
    const provider = await loadProvider();
    return provider.fetchCompanyInfoByQueries(subject, queries, context);
  }

  function loadProvider() {
    if (!providerPromise) providerPromise = Promise.resolve().then(
      () => providerFactory ? providerFactory() : buildProvider()
    );
    return providerPromise;
  }

  function buildProvider() {
    const modelService = structuredJsonModelService || createStructuredJsonModelService({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout
    });
    const pageRuntime = createCrawlerPageRuntime({
      rootDir,
      pythonPath: path.join(rootDir, ".venv/bin/python"),
      crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(rootDir, ".venv-crawl4ai/bin/python"),
      cleanPublicPageText,
      minParsedTextLength,
      webPageCorpusStore,
      structuredJsonModelService: modelService,
      appendAuditEvent,
      cacheTtlMs: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_TTL_MS"), 24 * 60 * 60 * 1000),
      cacheMaxEntries: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_MAX_ENTRIES"), 200)
    });
    return createCrawlerService({
      crawlerRuntimeConfig,
      companySearchIntents: COMPANY_SEARCH_INTENTS,
      minParsedTextLength,
      defaultSearchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CHROMIUM_SEARCH_TIMEOUT_MS"), 12000),
      noEvidenceText: NO_EVIDENCE_TEXT,
      cleanPublicPageText,
      webContentExtractor: pageRuntime.webContentExtractor,
      webPageCacheService: pageRuntime.webPageCacheService,
      pageContentQualityService: pageRuntime.pageContentQualityService,
      pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
      searchLimits: buildSearchLimits(getRuntimeEnvValue, defaults),
      appendAuditEvent,
      getCrawlerConfig,
      getWebSearchConfig,
      throwIfAborted,
      isAbortError,
      signalWithTimeout
    });
  }

  return Object.freeze({ region: "cn", provider: "chromium", search, searchCompany });
}

function buildSearchLimits(getRuntimeEnvValue, defaults = {}) {
  const maxHydratedPages = readPositiveInt(defaults.maxHydratedPages, 6);
  return {
    maxSearchQueries: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_MAX_SEARCH_QUERIES") || getRuntimeEnvValue("CRAWLER_MAX_SEARCH_QUERIES"),
      readPositiveInt(defaults.maxSearchQueries, 4)
    ),
    maxCandidatePages: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_MAX_CANDIDATE_PAGES") || getRuntimeEnvValue("CRAWLER_MAX_CANDIDATE_PAGES"),
      readPositiveInt(defaults.maxCandidatePages, 12)
    ),
    maxHydratedPages: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_MAX_HYDRATED_PAGES") || getRuntimeEnvValue("CRAWLER_MAX_HYDRATED_PAGES"),
      maxHydratedPages
    ),
    targetUsablePages: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_TARGET_USABLE_PAGES") || getRuntimeEnvValue("CRAWLER_TARGET_USABLE_PAGES"),
      maxHydratedPages
    ),
    pageFetchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
    searchResultLimit: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_CHROMIUM_SEARCH_MAX_RESULTS") || getRuntimeEnvValue("CHROMIUM_SEARCH_MAX_RESULTS"),
      8
    ),
    startupSiteSearchQueryLimit: readPositiveInt(
      getRuntimeEnvValue("FINANCING_RADAR_STARTUP_SITE_SEARCH_QUERY_LIMIT") || getRuntimeEnvValue("STARTUP_SITE_SEARCH_QUERY_LIMIT"),
      5
    )
  };
}

function createCnFinancingRadarSearchPortFromRuntime({ getCrawlerRuntime } = {}) {
  if (typeof getCrawlerRuntime !== "function") throw new TypeError("CN radar crawler runtime is required");
  return createCnFinancingRadarSearchPort({
    providerFactory: () => ({
      fetchConfiguredSearchInfo: async (...args) => (
        (await getCrawlerRuntime()).crawlerService.fetchConfiguredSearchInfo(...args)
      ),
      fetchCompanyInfoByQueries: async (...args) => (
        (await getCrawlerRuntime()).crawlerService.fetchCompanyInfoByQueries(...args)
      )
    })
  });
}

module.exports = { buildSearchLimits, createCnFinancingRadarSearchPort, createCnFinancingRadarSearchPortFromRuntime };
