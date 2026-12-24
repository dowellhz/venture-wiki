"use strict";

const path = require("node:path");
const { publicConfig } = require("../radar-company/financing-search-checkpoint-revisions.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const {
  COMPANY_SEARCH_INTENTS,
  ENGLISH_COMPANY_SEARCH_INTENTS,
  INTAKE_RULES
} = require("../shared/shared-config.js");
const {
  getCrawlerConfig,
  getCrawlerRuntimeConfig,
  getModelConfig,
  getRuntimeEnvValue,
  getWebSearchConfig
} = require("../shared/runtime-config.js");
const {
  COMPANY_SEARCH_ROUTES,
  resolveCompanySearchRoute
} = require("../company/research/company-search-language-routing-service.js");
const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createUsCompanySearchService } = require("../crawler/us-search-service.js");
const {
  buildCrawlerLimits,
  buildRuntimeEnglishCompanyCrawlerConfig,
  buildRuntimeUsCompanyRadarCrawlerConfig,
  isUsCompanyRadarPayload,
  readUsCompanyRadarConfig,
  US_COMPANY_SEARCH_INTENTS
} = require("./ingest-worker-runtime-utils.js");

function createIngestWorkerCrawlerRuntime({
  rootDir,
  appendAuditEvent,
  lifecycle,
  readPositiveIntEnv,
  webPageCorpusStore,
  rerankerService,
  structuredJsonModelService,
  minParsedTextLength = 20,
  playwrightBrowserType,
  createPageRuntime = createCrawlerPageRuntime,
  createResearchCrawler = createCrawlerService,
  readResearchConfig = () => ({ crawler: getCrawlerConfig(), webSearch: getWebSearchConfig(), runtime: getCrawlerRuntimeConfig(), model: getModelConfig() })
}) {
  let runtimeUsCompanyRadarConfig = {};
  let remediationRuntime = null;
  if (!webPageCorpusStore) throw new TypeError("webPageCorpusStore is required");
  const pageConfig = {
    rootDir, pythonPath: path.join(rootDir, ".venv/bin/python"),
    crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(rootDir, ".venv-crawl4ai/bin/python"),
    minParsedTextLength,
    cacheTtlMs: readPositiveIntEnv("WEB_PAGE_CACHE_TTL_MS", 24 * 60 * 60 * 1000),
    cacheMaxEntries: readPositiveIntEnv("WEB_PAGE_CACHE_MAX_ENTRIES", 200)
  };
  const pageRuntime = createPageRuntime({ ...pageConfig, playwrightBrowserType, cleanPublicPageText,
    webPageCorpusStore, structuredJsonModelService, appendAuditEvent });
  const { webContentExtractor, webPageCacheService, pageContentQualityService, pageContentAiAuditService } = pageRuntime;
  const common = createCommonCrawlerDeps({
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv,
    rerankerService,
    webContentExtractor,
    webPageCacheService,
    pageContentQualityService,
    pageContentAiAuditService,
    minParsedTextLength
  });
  const getPersonSearchRuntimeRevision = () => {
    const snapshot = readResearchConfig();
    return buildPipelineInputRevision({
      designVersion: "person-public-search-runtime-v1",
      crawler: publicConfig(snapshot.crawler),
      webSearch: publicConfig(snapshot.webSearch),
      model: publicConfig(snapshot.model),
      runtime: publicConfig(snapshot.runtime),
      limits: buildCrawlerLimits(readPositiveIntEnv, "CRAWLER", "CHROMIUM_SEARCH_MAX_RESULTS"),
      page: {
        minParsedTextLength: pageConfig.minParsedTextLength,
        cacheTtlMs: pageConfig.cacheTtlMs,
        cacheMaxEntries: pageConfig.cacheMaxEntries
      },
      searchTimeoutMs: common.defaultSearchTimeoutMs
    });
  };
  const crawlerService = createCrawlerService({
    ...common,
    companySearchIntents: COMPANY_SEARCH_INTENTS,
    getCrawlerConfig,
    getWebSearchConfig,
    searchLimits: buildCrawlerLimits(readPositiveIntEnv, "CRAWLER", "CHROMIUM_SEARCH_MAX_RESULTS")
  });
  const englishCompanyCrawlerService = createEnglishCompanyCrawler({
    common,
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv
  });
  const usCompanyRadarCrawlerService = createUsRadarCrawler({
    common,
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv,
    getRuntimeConfig: () => buildRuntimeUsCompanyRadarCrawlerConfig(runtimeUsCompanyRadarConfig)
  });
  return {
    crawlerService,
    webPageCorpusStore,
    getPersonSearchRuntimeRevision,
    getRemediationResearchRuntime: () => {
      const snapshot = structuredClone({ ...readResearchConfig(),
        limits: buildCrawlerLimits(readPositiveIntEnv, "CRAWLER", "CHROMIUM_SEARCH_MAX_RESULTS") });
      const runtimeKey = buildPipelineInputRevision(snapshot);
      if (remediationRuntime?.key === runtimeKey) return remediationRuntime.value;
      const value = {
        crawlerService: createResearchCrawler({ ...common, companySearchIntents: COMPANY_SEARCH_INTENTS,
          getCrawlerConfig: () => structuredClone(snapshot.crawler), getWebSearchConfig: () => structuredClone(snapshot.webSearch),
          crawlerRuntimeConfig: () => structuredClone(snapshot.runtime), searchLimits: snapshot.limits }),
        checkpointRevision: buildPipelineInputRevision({ designVersion: "lint-worker-research-runtime-v1",
          crawler: publicConfig(snapshot.crawler), webSearch: publicConfig(snapshot.webSearch), model: publicConfig(snapshot.model),
          runtime: publicConfig(snapshot.runtime), limits: snapshot.limits,
          pageConfig: checkpointPageConfig(pageConfig),
          searchTimeoutMs: common.defaultSearchTimeoutMs })
      };
      remediationRuntime = { key: runtimeKey, value };
      return value;
    },
    close: async () => {
      try { await pageRuntime.playwrightPageRenderer.close(); }
      finally { await pageRuntime.browserClient.close(); }
    },
    resolveCrawlerServiceForMaterial: (material, context = {}) => {
      const route = resolveCompanySearchRoute({ material, context, isUsCompanyRadarPayload });
      if (route === COMPANY_SEARCH_ROUTES.US_RADAR) return usCompanyRadarCrawlerService;
      if (route === COMPANY_SEARCH_ROUTES.ENGLISH) return englishCompanyCrawlerService;
      return crawlerService;
    },
    isUsCompanyRadarPayload,
    refreshRuntimeUsCompanyRadarConfig: async (store, readState) => {
      runtimeUsCompanyRadarConfig = await readUsCompanyRadarConfig(store, readState, runtimeUsCompanyRadarConfig);
    }
  };
}

function checkpointPageConfig(config = {}) {
  const normalizeRuntimePath = value => {
    const relative = path.relative(config.rootDir || "", value || "");
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? `<root>/${relative}` : value;
  };
  return {
    pythonPath: normalizeRuntimePath(config.pythonPath),
    crawl4aiPythonPath: normalizeRuntimePath(config.crawl4aiPythonPath),
    minParsedTextLength: config.minParsedTextLength,
    cacheTtlMs: config.cacheTtlMs,
    cacheMaxEntries: config.cacheMaxEntries
  };
}

function createCommonCrawlerDeps({
  appendAuditEvent,
  lifecycle,
  readPositiveIntEnv,
  rerankerService,
  webContentExtractor,
  webPageCacheService,
  pageContentQualityService,
  pageContentAiAuditService,
  minParsedTextLength
}) {
  return {
    crawlerRuntimeConfig: getCrawlerRuntimeConfig,
    minParsedTextLength,
    defaultSearchTimeoutMs: readPositiveIntEnv("CHROMIUM_SEARCH_TIMEOUT_MS", 12000),
    noEvidenceText: INTAKE_RULES.noEvidenceText,
    cleanPublicPageText,
    webContentExtractor,
    webPageCacheService,
    pageContentQualityService,
    pageContentAiAuditService,
    rerankerService,
    appendAuditEvent,
    throwIfAborted: lifecycle.throwIfAborted,
    isAbortError: lifecycle.isAbortError,
    signalWithTimeout: lifecycle.signalWithTimeout
  };
}

function createEnglishCompanyCrawler({ common, appendAuditEvent, lifecycle, readPositiveIntEnv }) {
  const provider = createDirectBingProvider({
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv,
    prefix: "COMPANY_ENGLISH",
    configuredScopes: ["company_ingest_english"]
  });
  return createCrawlerService({
    ...common,
    companySearchIntents: ENGLISH_COMPANY_SEARCH_INTENTS,
    defaultSearchTimeoutMs: readPositiveIntEnv("COMPANY_ENGLISH_SEARCH_TIMEOUT_MS", common.defaultSearchTimeoutMs),
    getCrawlerConfig: buildRuntimeEnglishCompanyCrawlerConfig,
    configuredSearchProvider: provider,
    searchLimits: buildCrawlerLimits(readPositiveIntEnv, "COMPANY_ENGLISH", "COMPANY_ENGLISH_DIRECT_BING_RESULT_LIMIT")
  });
}

function createUsRadarCrawler({ common, appendAuditEvent, lifecycle, readPositiveIntEnv, getRuntimeConfig }) {
  const provider = createDirectBingProvider({
    appendAuditEvent,
    lifecycle,
    readPositiveIntEnv,
    prefix: "US_COMPANY_RADAR"
  });
  return createCrawlerService({
    ...common,
    companySearchIntents: US_COMPANY_SEARCH_INTENTS,
    getCrawlerConfig: getRuntimeConfig,
    configuredSearchProvider: provider,
    searchLimits: buildCrawlerLimits(readPositiveIntEnv, "US_COMPANY_RADAR", "US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT")
  });
}

function createDirectBingProvider({
  appendAuditEvent,
  lifecycle,
  readPositiveIntEnv,
  prefix,
  configuredScopes
}) {
  return createUsCompanySearchService({
    appendAuditEvent,
    throwIfAborted: lifecycle.throwIfAborted,
    isAbortError: lifecycle.isAbortError,
    maxSearchQueries: readPositiveIntEnv(`${prefix}_MAX_SEARCH_QUERIES`, readPositiveIntEnv("CRAWLER_MAX_SEARCH_QUERIES", 3)),
    maxCandidatePages: readPositiveIntEnv(`${prefix}_MAX_CANDIDATE_PAGES`, readPositiveIntEnv("CRAWLER_MAX_CANDIDATE_PAGES", 6)),
    resultLimit: readPositiveIntEnv(`${prefix}_DIRECT_BING_RESULT_LIMIT`, readPositiveIntEnv("CHROMIUM_SEARCH_MAX_RESULTS", 4)),
    ...(configuredScopes ? { configuredScopes } : {})
  });
}

module.exports = { createIngestWorkerCrawlerRuntime };
