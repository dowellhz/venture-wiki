const path = require("node:path");
const {
  getCrawlerConfig,
  getEnglishCompanyCrawlerConfig,
  getUsCompanyRadarCrawlerConfig
} = require("../shared/runtime-config.js");
const {
  COMPANY_SEARCH_ROUTES,
  resolveCompanySearchRoute
} = require("../company/research/company-search-language-routing-service.js");
const { readPositiveIntEnv, isUsCompanyRadarPayload } = require("./server-utils.js");
const { readUsCompanyRadarConfig } = require("../us-company/radar-state-repository-adapter.js");

// Called only by the HTTP server, after .env has been loaded and before any pool is created.
function configureApiPoolDefaults({ env, ensureDefault }) {
  if (!env.POSTGRES_WIKI_POOL_MAX && !env.POSTGRES_POOL_MAX) {
    ensureDefault("POSTGRES_WIKI_POOL_MAX", "6");
  }
  if (!env.POSTGRES_POOL_IDLE_TIMEOUT_MS) {
    ensureDefault("POSTGRES_POOL_IDLE_TIMEOUT_MS", "120000");
  }
}

function createServerRuntimeConfig({
  rootDir,
  env = process.env,
  runtimeRefs,
  getReadState,
  isPostgresStorageEnabled,
  getPostgresWikiStore
} = {}) {
  const defaultSearchTimeoutMs = readPositiveIntEnv("CHROMIUM_SEARCH_TIMEOUT_MS", 12000, env);
  const crawlerSearchLimits = {
    maxSearchQueries: readPositiveIntEnv("CRAWLER_MAX_SEARCH_QUERIES", 3, env),
    maxCandidatePages: readPositiveIntEnv("CRAWLER_MAX_CANDIDATE_PAGES", 6, env),
    maxHydratedPages: readPositiveIntEnv("CRAWLER_MAX_HYDRATED_PAGES", 6, env),
    targetUsablePages: readPositiveIntEnv("CRAWLER_TARGET_USABLE_PAGES", 3, env),
    pageFetchTimeoutMs: readPositiveIntEnv("CRAWLER_PAGE_FETCH_TIMEOUT_MS", 12000, env),
    pageHostMaxConcurrency: readPositiveIntEnv("CRAWLER_PAGE_HOST_MAX_CONCURRENCY", 2, env),
    pageHostMinStartIntervalMs: readPositiveIntEnv("CRAWLER_PAGE_HOST_MIN_START_INTERVAL_MS", 250, env),
    pageHostAcquireTimeoutMs: readPositiveIntEnv("CRAWLER_PAGE_HOST_ACQUIRE_TIMEOUT_MS", 15000, env),
    shadowRerankEnabled: String(env.EXTERNAL_SEARCH_SHADOW_RERANK_ENABLED || "1") !== "0",
    shadowRerankTimeoutMs: readPositiveIntEnv("EXTERNAL_SEARCH_SHADOW_RERANK_TIMEOUT_MS", 5000, env),
    searchResultLimit: readPositiveIntEnv("CHROMIUM_SEARCH_MAX_RESULTS", 4, env),
    directBingResultLimit: readPositiveIntEnv("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT", 4, env)
  };

  function getRuntimeCrawlerConfig() {
    return getCrawlerConfig();
  }

  function getRuntimeUsCompanyRadarCrawlerConfig() {
    const base = getUsCompanyRadarCrawlerConfig();
    const radarConfig = runtimeRefs.runtimeUsCompanyRadarConfig || {};
    return {
      ...base,
      enabled: radarConfig.enabled || base.enabled || "1",
      scope: "us_company_radar",
      startupSiteEnabled: "0",
      searchLanguage: radarConfig.searchLanguage || base.searchLanguage || "en-US",
      searchCategories: radarConfig.searchCategories || base.searchCategories || "general,news",
      directBingBaseUrl: radarConfig.directBingBaseUrl || base.directBingBaseUrl || "https://www.bing.com",
      directBingBaseUrls: [
        radarConfig.directBingBaseUrl,
        ...(Array.isArray(base.directBingBaseUrls) ? base.directBingBaseUrls : []),
        base.directBingBaseUrl
      ].filter(Boolean)
    };
  }

  function getRuntimeEnglishCompanyCrawlerConfig() {
    return getEnglishCompanyCrawlerConfig();
  }

  function resolveCrawlerServiceForMaterial(material = {}, context = {}) {
    const route = resolveCompanySearchRoute({ material, context, isUsCompanyRadarPayload });
    if (route === COMPANY_SEARCH_ROUTES.US_RADAR) return runtimeRefs.usCompanyRadarCrawlerService;
    if (route === COMPANY_SEARCH_ROUTES.ENGLISH) return runtimeRefs.englishCompanyCrawlerService;
    return runtimeRefs.crawlerService;
  }

  async function refreshRuntimeUsCompanyRadarConfig() {
    try {
      const postgresWikiStore = getPostgresWikiStore?.();
      if (isPostgresStorageEnabled() && postgresWikiStore) {
        const config = await readUsCompanyRadarConfig(postgresWikiStore);
        runtimeRefs.runtimeUsCompanyRadarConfig = normalizeRadarConfig(config);
        return;
      }
      const state = await getReadState()();
      runtimeRefs.runtimeUsCompanyRadarConfig = normalizeRadarConfig(state?.usCompanyRadar?.config);
    } catch {
      runtimeRefs.runtimeUsCompanyRadarConfig = runtimeRefs.runtimeUsCompanyRadarConfig || {};
    }
  }

  return {
    crawlerSearchLimits,
    defaultSearchTimeoutMs,
    defaultUsCompanyRadarSearchTimeoutMs: readPositiveIntEnv("US_COMPANY_RADAR_SEARCH_TIMEOUT_MS", defaultSearchTimeoutMs, env),
    usCompanySearchIntents: [
      { key: "overview", query: "{company}" },
      { key: "official", query: "{company} official website company product" },
      { key: "founders", query: "{company} founders CEO leadership team" },
      { key: "funding", query: "{company} funding round investors valuation Series A seed" },
      { key: "news", query: "{company} startup funding news TechCrunch Crunchbase" },
      { key: "product", query: "{company} product customers business model" }
    ],
    getRuntimeCrawlerConfig,
    getRuntimeEnglishCompanyCrawlerConfig,
    getRuntimeUsCompanyRadarCrawlerConfig,
    refreshRuntimeUsCompanyRadarConfig,
    resolveCrawlerServiceForMaterial,
    crawlerPythonPath: path.join(rootDir, ".venv/bin/python"),
    crawl4aiPythonPath: env.CRAWL4AI_PYTHON || path.join(rootDir, ".venv-crawl4ai/bin/python")
  };
}

function normalizeRadarConfig(config) {
  return config && typeof config === "object" ? config : {};
}

module.exports = {
  configureApiPoolDefaults,
  createServerRuntimeConfig
};
