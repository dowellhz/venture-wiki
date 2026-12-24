const {
  getEnglishCompanyCrawlerConfig,
  getRuntimeEnvValue,
  getUsCompanyRadarCrawlerConfig
} = require("../shared/runtime-config.js");
const { normalizeCitations } = require("../qa/citation-normalizer.js");
const { readUsCompanyRadarConfig: readStoredRadarConfig } = require("../us-company/radar-state-repository-adapter.js");

const US_COMPANY_SEARCH_INTENTS = [
  { key: "overview", query: "{company}" },
  { key: "official", query: "{company} official website company product" },
  { key: "founders", query: "{company} founders CEO leadership team" },
  { key: "funding", query: "{company} funding round investors valuation Series A seed" },
  { key: "news", query: "{company} startup funding news TechCrunch Crunchbase" },
  { key: "product", query: "{company} product customers business model" }
];

function isUsableSourcePage(page, minLength) {
  return String(page?.rawText || "").trim().length >= minLength;
}

function buildCrawlerLimits(readPositiveIntEnv, prefix, resultLimitName) {
  const base = String(prefix || "CRAWLER").trim() || "CRAWLER";
  return {
    maxSearchQueries: readPositiveIntEnv(`${base}_MAX_SEARCH_QUERIES`, readPositiveIntEnv("CRAWLER_MAX_SEARCH_QUERIES", 3)),
    maxCandidatePages: readPositiveIntEnv(`${base}_MAX_CANDIDATE_PAGES`, readPositiveIntEnv("CRAWLER_MAX_CANDIDATE_PAGES", 6)),
    maxHydratedPages: readPositiveIntEnv(`${base}_MAX_HYDRATED_PAGES`, readPositiveIntEnv("CRAWLER_MAX_HYDRATED_PAGES", 6)),
    targetUsablePages: readPositiveIntEnv(`${base}_TARGET_USABLE_PAGES`, readPositiveIntEnv("CRAWLER_TARGET_USABLE_PAGES", 3)),
    pageFetchTimeoutMs: readPositiveIntEnv("CRAWLER_PAGE_FETCH_TIMEOUT_MS", 12000),
    pageHostMaxConcurrency: readPositiveIntEnv("CRAWLER_PAGE_HOST_MAX_CONCURRENCY", 2),
    pageHostMinStartIntervalMs: readPositiveIntEnv("CRAWLER_PAGE_HOST_MIN_START_INTERVAL_MS", 250),
    pageHostAcquireTimeoutMs: readPositiveIntEnv("CRAWLER_PAGE_HOST_ACQUIRE_TIMEOUT_MS", 15000),
    shadowRerankEnabled: String(getRuntimeEnvValue("EXTERNAL_SEARCH_SHADOW_RERANK_ENABLED") || "1") !== "0",
    shadowRerankTimeoutMs: readPositiveIntEnv("EXTERNAL_SEARCH_SHADOW_RERANK_TIMEOUT_MS", 5000),
    [prefix === "CRAWLER" ? "searchResultLimit" : "directBingResultLimit"]: readPositiveIntEnv(resultLimitName, readPositiveIntEnv("CHROMIUM_SEARCH_MAX_RESULTS", 4))
  };
}

function isUsCompanyRadarPayload(payload = {}) {
  if (!payload || typeof payload !== "object") return false;
  const values = [payload.sourceType, payload.channel, payload.uploader].map((value) => String(value || "").trim());
  return values.some((value) => ["US公司雷达", "US雷达", "US radar", "US雷达后台"].includes(value))
    || (Array.isArray(payload.materials) && payload.materials.some((item) => isUsCompanyRadarPayload(item)));
}

function buildRuntimeUsCompanyRadarCrawlerConfig(config = {}) {
  const base = getUsCompanyRadarCrawlerConfig();
  return {
    ...base,
    enabled: config.enabled || base.enabled || "1",
    scope: "us_company_radar",
    startupSiteEnabled: "0",
    searchLanguage: config.searchLanguage || base.searchLanguage || "en-US",
    searchCategories: config.searchCategories || base.searchCategories || "general,news",
    directBingBaseUrl: config.directBingBaseUrl || base.directBingBaseUrl || "https://www.bing.com",
    directBingBaseUrls: [config.directBingBaseUrl, ...(Array.isArray(base.directBingBaseUrls) ? base.directBingBaseUrls : []), base.directBingBaseUrl].filter(Boolean)
  };
}

function buildRuntimeEnglishCompanyCrawlerConfig() {
  return getEnglishCompanyCrawlerConfig();
}

async function readUsCompanyRadarConfig(postgresWikiStore, readState, current = {}) {
  try {
    if (postgresWikiStore?.isEnabled?.()) {
      return normalizeConfig(await readStoredRadarConfig(postgresWikiStore));
    }
    return normalizeConfig((await readState())?.usCompanyRadar?.config);
  } catch {
    return current || {};
  }
}

function normalizeConfig(config) {
  return config && typeof config === "object" ? config : {};
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  buildCrawlerLimits,
  buildRuntimeEnglishCompanyCrawlerConfig,
  buildRuntimeUsCompanyRadarCrawlerConfig,
  defaultId,
  isUsableSourcePage,
  isUsCompanyRadarPayload,
  normalizeCitations,
  readUsCompanyRadarConfig,
  US_COMPANY_SEARCH_INTENTS
};
