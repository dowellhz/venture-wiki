"use strict";

const path = require("node:path");

const { createStructuredJsonModelService } = require("../ai/public.js");
const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");
const {
  isAbortError,
  signalWithTimeout,
  throwIfAborted
} = require("../storage/jobs/job-abort.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { createCrawlerPageRuntime } = require("./crawler-page-runtime.js");
const { createCrawlerService } = require("./crawler-service.js");
const { readPositiveInt } = require("./crawler-utils.js");
const { createUsCompanySearchService } = require("./us-search-service.js");
const { createWebContentExtractor } = require("./web-content-extractor.js");

const MIN_PARSED_TEXT_LENGTH = 20;

function createUsCompanyProfileRefreshSearchPort({
  searchPort = null,
  getConfigValue = () => ""
} = {}) {
  const limits = buildProfileRefreshLimits(getConfigValue);
  return Object.freeze({
    region: "overseas",
    provider: "bing-direct",
    limits,
    search: async (subject, queries, context = {}) => {
      if (typeof searchPort?.search !== "function") {
        return { pages: [], urls: [], providers: [] };
      }
      return searchPort.search(subject, queries, {
        ...context,
        queryLimit: limits.maxSearchQueries,
        maxCandidatePages: limits.maxCandidatePages,
        maxHydratedPages: limits.maxHydratedPages,
        targetUsablePages: limits.targetUsablePages
      });
    }
  });
}

function createDefaultUsCompanyProfileRefreshSearchPort({
  crawlerRuntimeConfig,
  rootDir = path.resolve(__dirname, ".."),
  getConfigValue = () => "",
  getModelConfig = () => ({}),
  getRadarCrawlerConfig = () => ({}),
  createExtractor = createWebContentExtractor,
  createSearchProvider = createUsCompanySearchService,
  createCrawler = createCrawlerService
} = {}) {
  const crawl4aiPythonPath = getConfigValue("CRAWL4AI_PYTHON")
    || path.join(rootDir, ".venv-crawl4ai/bin/python");
  const pageRuntime = createExtractor === createWebContentExtractor
    ? createCrawlerPageRuntime({
      rootDir,
      pythonPath: path.join(rootDir, ".venv/bin/python"),
      crawl4aiPythonPath,
      cleanPublicPageText,
      minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
      structuredJsonModelService: createStructuredJsonModelService({
        readRuntimeEnv: getConfigValue,
        getModelConfig,
        appendAuditEvent: async () => {},
        signalWithTimeout
      }),
      appendAuditEvent: async () => {},
      cacheTtlMs: readPositiveInt(getConfigValue("WEB_PAGE_CACHE_TTL_MS"), 24 * 60 * 60 * 1000),
      cacheMaxEntries: readPositiveInt(getConfigValue("WEB_PAGE_CACHE_MAX_ENTRIES"), 200)
    })
    : {
      webContentExtractor: createExtractor({
        pythonPath: path.join(rootDir, ".venv/bin/python"),
        crawl4aiPythonPath,
        crawl4aiScript: path.join(rootDir, "scripts/extract-web-content-crawl4ai.py"),
        trafilaturaScript: path.join(rootDir, "scripts/extract-web-content.py"),
        cleanPublicPageText
      })
    };
  const limits = buildProfileRefreshLimits(getConfigValue);
  const searchProvider = createSearchProvider({
    maxSearchQueries: limits.maxSearchQueries,
    maxCandidatePages: limits.maxCandidatePages,
    resultLimit: limits.searchResultLimit,
    throwIfAborted,
    isAbortError,
    appendAuditEvent: async () => {}
  });
  const crawlerService = createCrawler({
    crawlerRuntimeConfig,
    companySearchIntents: [],
    minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
    defaultSearchTimeoutMs: 12000,
    noEvidenceText: NO_EVIDENCE_TEXT,
    cleanPublicPageText,
    webContentExtractor: pageRuntime.webContentExtractor,
    webPageCacheService: pageRuntime.webPageCacheService,
    pageContentQualityService: pageRuntime.pageContentQualityService,
    pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
    searchLimits: {
      maxSearchQueries: 8,
      maxCandidatePages: 14,
      maxHydratedPages: limits.maxHydratedPages,
      targetUsablePages: limits.targetUsablePages,
      pageFetchTimeoutMs: readPositiveInt(getConfigValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
      searchResultLimit: readPositiveInt(getConfigValue("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT"), 5)
    },
    appendAuditEvent: async () => {},
    getCrawlerConfig: () => getRuntimeUsCompanyRadarCrawlerConfig(getRadarCrawlerConfig),
    configuredSearchProvider: searchProvider,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  });
  return createUsCompanyProfileRefreshSearchPort({
    searchPort: {
      search: (subject, queries, context) => (
        crawlerService.fetchConfiguredSearchInfo(subject, queries, context)
      )
    },
    getConfigValue
  });
}

function buildProfileRefreshLimits(getConfigValue = () => "") {
  return Object.freeze({
    maxSearchQueries: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_MAX_SEARCH_QUERIES"), 8),
    maxCandidatePages: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_MAX_CANDIDATE_PAGES"), 14),
    maxHydratedPages: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_MAX_HYDRATED_PAGES"), 10),
    targetUsablePages: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_TARGET_USABLE_PAGES"), 6),
    searchResultLimit: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_RESULT_LIMIT"), 5),
    maxAddedSources: readPositiveInt(getConfigValue("US_COMPANY_PROFILE_REFRESH_ADDED_SOURCES"), 8)
  });
}

function getRuntimeUsCompanyRadarCrawlerConfig(readConfig = () => ({})) {
  const base = readConfig();
  return {
    ...base,
    provider: "BingDirect",
    enabled: "1",
    scope: "us_company_radar",
    startupSiteEnabled: "0",
    searchLanguage: base.searchLanguage || "en-US",
    searchCategories: base.searchCategories || "general,news",
    directBingBaseUrl: base.directBingBaseUrl || "https://www.bing.com",
    directBingBaseUrls: [
      ...(Array.isArray(base.directBingBaseUrls) ? base.directBingBaseUrls : []),
      base.directBingBaseUrl,
      "https://www.bing.com"
    ].filter(Boolean)
  };
}

module.exports = {
  buildProfileRefreshLimits,
  createDefaultUsCompanyProfileRefreshSearchPort,
  createUsCompanyProfileRefreshSearchPort,
  getRuntimeUsCompanyRadarCrawlerConfig
};
