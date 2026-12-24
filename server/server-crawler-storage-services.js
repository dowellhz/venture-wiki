const { createServerRadarModelBudgetRuntime } = require("./server-radar-model-budget-runtime.js");
const path = require("node:path");
const { chromium } = require("playwright");
const { FEATURE_FLAGS, createFeatureFlags } = require("../shared/feature-flags.js");
const {
  COMPANY_SEARCH_INTENTS,
  INTAKE_RULES,
  investmentFieldTaxonomy
} = require("../shared/shared-config.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createCrawl4AIBrowserClient } = require("../crawler/crawl4ai-browser-client.js");
const { createGithubRepositorySourceService } = require("../crawler/github-repository-source-service.js");
const { createPageContentAiAuditService } = require("../crawler/page-content-ai-audit-service.js");
const { createPageContentQualityService } = require("../crawler/page-content-quality-service.js");
const { createPlaywrightPageRenderer } = require("../crawler/playwright-page-renderer.js");
const { createWebPageCacheService } = require("../crawler/web-page-cache-service.js");
const { createWebContentExtractor } = require("../crawler/web-content-extractor.js");
const { createLocalModelRevisionReader } = require("../rag/local-model-revision.js");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createResearchAgentService } = require("../company/public.js");
const { createProspectusReportQualityPolicy } = require("../industry-prospectus/public.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createIndustryResearchService } = require("../report/industry-research-service.js");
const { createIndustryResearchSourceService } = require("../report/industry-research-source-service.js");
const { createIndustryResearchAuditService } = require("../report/industry-research-audit-service.js");
const { createIndustryResearchPlanService } = require("../report/industry-research-plan-service.js");
const {
  withRelationExecutionTransaction
} = require("../storage/postgres/content-relation/postgres-relation-execution-guard.js");
const { createContentRelationService } = require("../content-relation/content-relation-service.js");
const { createRecommendationRuntime } = require("../recommendation/recommendation-runtime.js");
const { createPostgresVectorStore } = require("../storage/postgres/postgres-vector-store.js");
const {
  createPostgresServerRuntimeStorage
} = require("../storage/data-access/postgres-server-runtime-storage.js");
const { createPostgresBackedStateAccess } = require("../storage/postgres/postgres-backed-state-access.js");
const { createWikiRepositoryV2 } = require("../repositories/wiki-repository-v2.js");
const { readPositiveIntEnv } = require("./server-utils.js");
const {
  registerDirectBingCrawlerServices
} = require("./server-direct-bing-crawler-services.js");
const {
  getContentRecommendationConfig,
  getContentRelationConfig,
  getCrawlerRuntimeConfig, getRuntimeEnvValue
} = require("../shared/runtime-config.js");

function registerCrawlerAndStorageServices(container, {
  paths,
  env = process.env,
  runtimeRefs,
  runtimeConfig,
  textRuntime,
  appendAuditEvent,
  entryContentStore,
  stateStore,
  id,
  now,
  lifecycle,
  logger
} = {}) {
  const postgresRuntimeStorage = createPostgresServerRuntimeStorage({
    appendAuditEvent,
    entryContentStore,
    rootDir: paths.rootDir
  });
  container
    .register("playwrightPageRenderer", () => createPlaywrightPageRenderer({
      browserType: chromium,
      logger
    }))
    .register("crawl4aiBrowserClient", () => createCrawl4AIBrowserClient({
      pythonPath: runtimeConfig.crawl4aiPythonPath,
      scriptPath: path.join(paths.rootDir, "scripts/crawl4ai-browser-service.py"),
      logger
    }))
    .register("webContentExtractor", ({ crawl4aiBrowserClient, playwrightPageRenderer }) => createWebContentExtractor({
      pythonPath: runtimeConfig.crawlerPythonPath,
      crawl4aiPythonPath: runtimeConfig.crawl4aiPythonPath,
      crawl4aiScript: path.join(paths.rootDir, "scripts/extract-web-content-crawl4ai.py"),
      crawl4aiBrowserClient,
      playwrightPageRenderer,
      trafilaturaScript: path.join(paths.rootDir, "scripts/extract-web-content.py"),
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      minParsedTextLength: textRuntime.minParsedTextLength
    }), ["crawl4aiBrowserClient", "playwrightPageRenderer"])
    .register("pageContentQualityService", () => createPageContentQualityService({
      minTextLength: textRuntime.minParsedTextLength
    }))
    .register("pageContentAiAuditService", ({ structuredJsonModelService }) => createPageContentAiAuditService({
      structuredJsonModelService,
      appendAuditEvent
    }), ["structuredJsonModelService"])
    .registerValue("webPageCorpusStore", postgresRuntimeStorage.webPageCorpusStore)
    .register("webPageCacheService", ({ webPageCorpusStore }) => createWebPageCacheService({
      corpusStore: webPageCorpusStore,
      ttlMs: readPositiveIntEnv("WEB_PAGE_CACHE_TTL_MS", 24 * 60 * 60 * 1000, env),
      memoryMaxEntries: readPositiveIntEnv("WEB_PAGE_CACHE_MAX_ENTRIES", 200, env)
    }), ["webPageCorpusStore"])
    .register("rerankerService", () => createRerankerService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent, readLocalModelRevision: createLocalModelRevisionReader() }))
    .register("crawlerService", ({
      webContentExtractor,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService
    }) => createCrawlerService({
      crawlerRuntimeConfig: getCrawlerRuntimeConfig,
      companySearchIntents: COMPANY_SEARCH_INTENTS,
      minParsedTextLength: textRuntime.minParsedTextLength,
      defaultSearchTimeoutMs: runtimeConfig.defaultSearchTimeoutMs,
      noEvidenceText: INTAKE_RULES.noEvidenceText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      webContentExtractor,
      webPageCacheService,
      pageContentQualityService,
      pageContentAiAuditService,
      rerankerService,
      searchLimits: runtimeConfig.crawlerSearchLimits,
      appendAuditEvent,
      getCrawlerConfig: runtimeConfig.getRuntimeCrawlerConfig,
      getWebSearchConfig: require("../shared/runtime-config.js").getWebSearchConfig,
      throwIfAborted: lifecycle.throwIfAborted,
      isAbortError: lifecycle.isAbortError,
      signalWithTimeout: lifecycle.signalWithTimeout
    }), [
      "webContentExtractor",
      "webPageCacheService",
      "pageContentQualityService",
      "pageContentAiAuditService",
      "rerankerService"
    ]);

  registerDirectBingCrawlerServices(container, {
    env,
    runtimeConfig,
    textRuntime,
    appendAuditEvent,
    lifecycle
  });

  container
    .register("researchAgentService", ({ crawlerService }) => createResearchAgentService({
      getRuntimeValue: getRuntimeEnvValue,
      crawlerService,
      resolveCrawlerServiceForMaterial: runtimeConfig.resolveCrawlerServiceForMaterial,
      getModelConfig: require("../shared/runtime-config.js").getModelConfig,
      appendAuditEvent,
      templates: require("../shared/shared-config.js").templates,
      noEvidenceText: INTAKE_RULES.noEvidenceText,
      normalizeWikiText: textRuntime.normalizeWikiText,
      signalWithTimeout: lifecycle.signalWithTimeout,
      isAbortError: lifecycle.isAbortError
    }), ["crawlerService"])
    .register("openDeepResearchClient", () => createOpenDeepResearchClient({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig: require("../shared/runtime-config.js").getModelConfig,
      appendAuditEvent,
      signalWithTimeout: lifecycle.signalWithTimeout,
      isAbortError: lifecycle.isAbortError
    }))
    .register("structuredJsonModelService", () => createStructuredJsonModelService({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig: require("../shared/runtime-config.js").getModelConfig,
      appendAuditEvent,
      signalWithTimeout: lifecycle.signalWithTimeout
    }))
    .register("industryResearchAuditService", ({ structuredJsonModelService }) => (
      createIndustryResearchAuditService({
        structuredJsonModelService,
        appendAuditEvent
      })
    ), ["structuredJsonModelService"])
    .register("industryResearchPlanService", ({ structuredJsonModelService }) => (
      createIndustryResearchPlanService({
        structuredJsonModelService,
        appendAuditEvent,
        now
      })
    ), ["structuredJsonModelService"])
    .register("githubRepositorySourceService", () => createGithubRepositorySourceService({
      fetchImpl: globalThis.fetch,
      authorizationToken: getRuntimeEnvValue("GITHUB_TOKEN") || getRuntimeEnvValue("GH_TOKEN") || "",
      now
    }))
    .register("industryResearchSourceService", ({ crawlerService, githubRepositorySourceService, industryResearchAuditService }) => (
      createIndustryResearchSourceService({
        crawlerService,
        githubRepositorySourceService,
        researchAuditService: industryResearchAuditService,
        appendAuditEvent,
        now
      })
    ), ["crawlerService", "githubRepositorySourceService", "industryResearchAuditService"])
    .register("industryResearchService", ({ openDeepResearchClient, industryResearchPlanService, industryResearchSourceService }) => createIndustryResearchService({
      openDeepResearchClient,
      researchPlanService: industryResearchPlanService,
      researchSourceService: industryResearchSourceService,
      prospectusQualityPolicy: createProspectusReportQualityPolicy(),
      fetchImpl: globalThis.fetch,
      appendAuditEvent,
      normalizeWikiText: textRuntime.normalizeWikiText,
      now
    }), ["openDeepResearchClient", "industryResearchPlanService", "industryResearchSourceService"])
    .register("vectorStore", () => createPostgresVectorStore({ appendAuditEvent }))
    .registerValue("postgresWikiStore", postgresRuntimeStorage.dataAccess)
    .register("recommendationRuntime", ({ postgresWikiStore }) => createRecommendationRuntime({
      postgresWikiStore,
      recommendationRepository: postgresRuntimeStorage.recommendationRepository,
      appendAuditEvent,
      now,
      config: getContentRecommendationConfig(env)
    }), ["postgresWikiStore"])
    .registerValue("legalDocumentStore", postgresRuntimeStorage.legalDocumentStore)
    .register("featureFlags", ({ postgresWikiStore }) => createFeatureFlags({
      [FEATURE_FLAGS.POSTGRES_STORAGE]: () => Boolean(postgresWikiStore?.isEnabled?.())
    }), ["postgresWikiStore"])
    .register("wikiRepositoryV2", ({ postgresWikiStore }) => createWikiRepositoryV2({ postgresWikiStore }), ["postgresWikiStore"])
    .register("researchGraphService", () => postgresRuntimeStorage.createResearchGraphService({
      investmentFieldTaxonomy,
      writesEnabled: getContentRelationConfig(env).legacyGraphWritesEnabled,
      withRelationExecutionTransaction,
      id,
      now
    }))
    .register("contentRelationService", ({ postgresWikiStore, researchGraphService }) => createContentRelationService({
      postgresWikiStore,
      repository: postgresRuntimeStorage.contentRelationRepository,
      now,
      config: getContentRelationConfig(env),
      prepareRadarRelationBudget: createServerRadarModelBudgetRuntime(postgresWikiStore).prepareRelation,
      getModelConfig: require("../shared/runtime-config.js").getModelConfig,
      appendAuditEvent,
      signalWithTimeout: lifecycle.signalWithTimeout,
      logger,
      researchGraphService
    }), ["postgresWikiStore", "researchGraphService"])
    .register("postgresBackedStateAccess", ({ postgresWikiStore }) => createPostgresBackedStateAccess({
      stateStore,
      postgresWikiStore,
      appendAuditEvent,
      actor: "server"
    }), ["postgresWikiStore"]);

  runtimeRefs.crawlerService = container.get("crawlerService");
  runtimeRefs.englishCompanyCrawlerService = container.get("englishCompanyCrawlerService");
  runtimeRefs.usCompanyRadarCrawlerService = container.get("usCompanyRadarCrawlerService");
  runtimeRefs.postgresWikiStore = container.get("postgresWikiStore");
  runtimeRefs.postgresRuntimeStorage = postgresRuntimeStorage;
}

module.exports = {
  registerCrawlerAndStorageServices
};
