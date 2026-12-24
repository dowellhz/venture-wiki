const { STARTUP_SITE_CONFIGS } = require("./constants.js");
const { normalizeDirectBingBaseUrls } = require("./url-utils.js");

function getCrawlerConfig() {
  const enabled = process.env.SEARCH_ENABLED || "";
  const startupSiteEnabled = process.env.STARTUP_SITE_SEARCH_ENABLED || "";
  return {
    provider: "chromium",
    enabled: enabled || "1",
    startupSiteEnabled: startupSiteEnabled || "1",
    chromiumSearchEnabled: "1",
    chromiumSearchBaseUrl: process.env.CHROMIUM_SEARCH_BASE_URL || "http://127.0.0.1:8090",
    searchLanguage: process.env.CHROMIUM_SEARCH_DEFAULT_LANGUAGE || "zh-CN",
    searchCategories: process.env.CHROMIUM_SEARCH_DEFAULT_CATEGORIES || "general",
    startupSites: STARTUP_SITE_CONFIGS.map((site) => ({
      id: site.id,
      name: site.name,
      enabled: process.env[site.envKey] || "1"
    })),
    startupSiteToggles: Object.fromEntries(STARTUP_SITE_CONFIGS.map((site) => [site.id, process.env[site.envKey] || "1"])),
    extractor: "Crawl4AI -> trafilatura -> readability",
    crawl4aiPython: process.env.CRAWL4AI_PYTHON || ".venv-crawl4ai/bin/python"
  };
}

function getUsCompanyRadarCrawlerConfig() {
  const base = getCrawlerConfig();
  const directBingBaseUrls = normalizeDirectBingBaseUrls(
    process.env.US_COMPANY_RADAR_DIRECT_BING_BASE_URLS,
    process.env.US_COMPANY_RADAR_DIRECT_BING_BASE_URL || "https://www.bing.com"
  );
  const config = {
    ...base,
    provider: "BingDirect",
    enabled: process.env.US_COMPANY_RADAR_SEARCH_ENABLED || base.enabled || "1",
    startupSiteEnabled: process.env.US_COMPANY_RADAR_STARTUP_SITE_SEARCH_ENABLED || "0",
    searchLanguage: process.env.US_COMPANY_RADAR_SEARCH_LANGUAGE || "en-US",
    searchCategories: process.env.US_COMPANY_RADAR_SEARCH_CATEGORIES || "general,news",
    debugSearch: process.env.US_COMPANY_RADAR_SEARCH_DEBUG || "0",
    directBingBaseUrl: directBingBaseUrls[0] || "https://www.bing.com",
    directBingBaseUrls,
    startupSites: (base.startupSites || []).map((site) => ({
      ...site,
      enabled: process.env[`US_COMPANY_RADAR_${String(site.id || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_ENABLED`] || "0"
    })),
    startupSiteToggles: Object.fromEntries((base.startupSites || []).map((site) => [
      site.id,
      process.env[`US_COMPANY_RADAR_${String(site.id || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_ENABLED`] || "0"
    ])),
    scope: "us_company_radar"
  };
  delete config.chromiumSearchEnabled;
  delete config.chromiumSearchBaseUrl;
  return config;
}

function getEnglishCompanyCrawlerConfig() {
  const directBingBaseUrls = normalizeDirectBingBaseUrls(
    process.env.COMPANY_ENGLISH_DIRECT_BING_BASE_URLS,
    process.env.COMPANY_ENGLISH_DIRECT_BING_BASE_URL || "https://www.bing.com"
  );
  return {
    provider: "BingDirect",
    enabled: process.env.COMPANY_ENGLISH_SEARCH_ENABLED || process.env.SEARCH_ENABLED || "1",
    startupSiteEnabled: "0",
    searchLanguage: process.env.COMPANY_ENGLISH_SEARCH_LANGUAGE || "en-US",
    searchCategories: process.env.COMPANY_ENGLISH_SEARCH_CATEGORIES || "general,news",
    directBingBaseUrl: directBingBaseUrls[0] || "https://www.bing.com",
    directBingBaseUrls,
    scope: "company_ingest_english"
  };
}

function getCrawlerRuntimeConfig() {
  return {
    allowBuiltinCrawl: process.env.ALLOW_BUILTIN_CRAWL === "1",
    crawl4aiPythonPath: process.env.CRAWL4AI_PYTHON || "",
    searchLimits: {
      maxPageHtmlChars: process.env.CRAWLER_MAX_PAGE_HTML_CHARS || "",
      pageFetchMaxAttempts: process.env.CRAWLER_PAGE_FETCH_MAX_ATTEMPTS || "",
      pageFetchRetryDelayMs: process.env.CRAWLER_PAGE_FETCH_RETRY_DELAY_MS || "",
      pageFailureCacheTtlMs: process.env.CRAWLER_PAGE_FAILURE_CACHE_TTL_MS || "",
      pageHostMaxConcurrency: process.env.CRAWLER_PAGE_HOST_MAX_CONCURRENCY || "",
      pageHostMinStartIntervalMs: process.env.CRAWLER_PAGE_HOST_MIN_START_INTERVAL_MS || "",
      pageHostAcquireTimeoutMs: process.env.CRAWLER_PAGE_HOST_ACQUIRE_TIMEOUT_MS || ""
    },
    webSearchApiKey: process.env.WEB_SEARCH_API_KEY || "",
    deepseekApiKey: process.env.DEEPSEEK_API_KEY || ""
  };
}

module.exports = {
  getCrawlerConfig,
  getCrawlerRuntimeConfig,
  getEnglishCompanyCrawlerConfig,
  getUsCompanyRadarCrawlerConfig
};
