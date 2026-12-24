"use strict";

const path = require("node:path");
const { chromium } = require("playwright");

const { createStructuredJsonModelService } = require("../ai/public.js");
const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { createCrawlerPageRuntime } = require("./crawler-page-runtime.js");
const { createCrawlerService } = require("./crawler-service.js");
const { readPositiveInt } = require("./crawler-utils.js");
const { createUsCompanySearchService } = require("./us-search-service.js");

const MIN_PARSED_TEXT_LENGTH = 20;
const US_COMPANY_SEARCH_INTENTS = Object.freeze([
  { key: "overview", query: "{company}" },
  { key: "official", query: "{company} official website company product" },
  { key: "founders", query: "{company} founders CEO leadership team" },
  { key: "funding", query: "{company} funding round investors valuation Series A seed" },
  { key: "news", query: "{company} startup funding news TechCrunch Crunchbase" },
  { key: "product", query: "{company} product customers business model" }
]);

function createUsCompanyRadarSearchPort({
  crawlerRuntimeConfig,
  rootDir,
  appendAuditEvent = async () => {},
  webPageCorpusStore = null,
  getConfigValue = () => "",
  getCrawlerConfig = () => ({}),
  getModelConfig = () => ({}),
  providerFactory = null,
  playwrightBrowserType = chromium,
  throwIfAborted,
  isAbortError,
  signalWithTimeout
} = {}) {
  let providerPromise = null;
  const audit = createAuditRecorder(appendAuditEvent);

  async function search(subject, queries, context = {}) {
    const provider = await loadProvider();
    return provider.fetchConfiguredSearchInfo(subject, queries, context);
  }

  async function fetchPublicPage(url, context = {}) {
    const provider = await loadProvider();
    if (typeof provider.fetchPublicPage !== "function") {
      throw new Error("US radar public page fetch is unavailable");
    }
    return provider.fetchPublicPage(url, context);
  }

  function loadProvider() {
    if (!providerPromise) providerPromise = Promise.resolve().then(
      () => providerFactory ? providerFactory() : buildProvider()
    );
    return providerPromise;
  }

  async function buildProvider() {
    const limits = buildUsCompanyRadarSearchLimits(getConfigValue);
    const structuredJsonModelService = createStructuredJsonModelService({
      readRuntimeEnv: getConfigValue,
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout
    });
    const pageRuntime = createCrawlerPageRuntime({
      rootDir,
      pythonPath: path.join(rootDir, ".venv/bin/python"),
      crawl4aiPythonPath: getConfigValue("CRAWL4AI_PYTHON")
        || path.join(rootDir, ".venv-crawl4ai/bin/python"),
      playwrightBrowserType,
      cleanPublicPageText,
      minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
      webPageCorpusStore,
      structuredJsonModelService,
      appendAuditEvent,
      cacheTtlMs: readPositiveInt(getConfigValue("WEB_PAGE_CACHE_TTL_MS"), 24 * 60 * 60 * 1000),
      cacheMaxEntries: readPositiveInt(getConfigValue("WEB_PAGE_CACHE_MAX_ENTRIES"), 200)
    });
    const readiness = await pageRuntime.playwrightPageRenderer.probe();
    await Promise.resolve(audit.record("crawler.playwright.readiness", {
      actor: "US radar",
      available: readiness.ok,
      error: readiness.error || "",
      errorCode: readiness.errorCode || ""
    })).catch(() => {});
    const searchProvider = createUsCompanySearchService({
      appendAuditEvent,
      throwIfAborted,
      isAbortError,
      maxSearchQueries: limits.maxSearchQueries,
      maxCandidatePages: limits.maxCandidatePages,
      resultLimit: limits.directBingResultLimit
    });
    return createCrawlerService({
      crawlerRuntimeConfig,
      companySearchIntents: US_COMPANY_SEARCH_INTENTS,
      minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
      defaultSearchTimeoutMs: limits.searchTimeoutMs,
      noEvidenceText: NO_EVIDENCE_TEXT,
      cleanPublicPageText,
      webContentExtractor: pageRuntime.webContentExtractor,
      webPageCacheService: pageRuntime.webPageCacheService,
      pageContentQualityService: pageRuntime.pageContentQualityService,
      pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
      searchLimits: {
        maxSearchQueries: limits.maxSearchQueries,
        maxCandidatePages: limits.maxCandidatePages,
        maxHydratedPages: limits.maxHydratedPages,
        targetUsablePages: limits.targetUsablePages,
        pageFetchTimeoutMs: limits.pageFetchTimeoutMs,
        directBingResultLimit: limits.directBingResultLimit
      },
      appendAuditEvent,
      getCrawlerConfig,
      configuredSearchProvider: searchProvider,
      throwIfAborted,
      isAbortError,
      signalWithTimeout
    });
  }

  return Object.freeze({
    region: "overseas",
    provider: "bing-direct",
    fetchPublicPage,
    search
  });
}

function createUsCompanyRadarSearchPortFromCrawler({ crawlerService = null } = {}) {
  return Object.freeze({
    region: "overseas",
    provider: "bing-direct",
    ...(typeof crawlerService?.fetchPublicPage === "function"
      ? { fetchPublicPage: (url, context) => crawlerService.fetchPublicPage(url, context) }
      : {}),
    search: async (subject, queries, context = {}) => {
      if (typeof crawlerService?.fetchConfiguredSearchInfo !== "function") {
        return { pages: [], urls: [], text: "", providers: [] };
      }
      return crawlerService.fetchConfiguredSearchInfo(subject, queries, context);
    }
  });
}

function buildUsCompanyRadarSearchLimits(getConfigValue = () => "") {
  return Object.freeze({
    maxSearchQueries: readPositiveInt(
      getConfigValue("US_COMPANY_RADAR_MAX_SEARCH_QUERIES"),
      readPositiveInt(getConfigValue("CRAWLER_MAX_SEARCH_QUERIES"), 3)
    ),
    maxCandidatePages: readPositiveInt(
      getConfigValue("US_COMPANY_RADAR_MAX_CANDIDATE_PAGES"),
      readPositiveInt(getConfigValue("CRAWLER_MAX_CANDIDATE_PAGES"), 6)
    ),
    maxHydratedPages: readPositiveInt(
      getConfigValue("US_COMPANY_RADAR_MAX_HYDRATED_PAGES"),
      readPositiveInt(getConfigValue("CRAWLER_MAX_HYDRATED_PAGES"), 6)
    ),
    targetUsablePages: readPositiveInt(
      getConfigValue("US_COMPANY_RADAR_TARGET_USABLE_PAGES"),
      readPositiveInt(getConfigValue("CRAWLER_TARGET_USABLE_PAGES"), 3)
    ),
    pageFetchTimeoutMs: readPositiveInt(getConfigValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
    directBingResultLimit: readPositiveInt(getConfigValue("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT"), 4),
    searchTimeoutMs: readPositiveInt(getConfigValue("US_COMPANY_RADAR_SEARCH_TIMEOUT_MS"), 12000)
  });
}

module.exports = {
  MIN_PARSED_TEXT_LENGTH,
  US_COMPANY_SEARCH_INTENTS,
  buildUsCompanyRadarSearchLimits,
  createUsCompanyRadarSearchPort,
  createUsCompanyRadarSearchPortFromCrawler
};
