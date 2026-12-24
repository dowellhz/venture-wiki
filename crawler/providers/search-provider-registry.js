const { createChromiumSearchProvider } = require("./chromium-search-provider.js");
const { createBochaProvider } = require("./bocha-provider.js");
const { isSearchProvider } = require("./search-provider.js");

function createCrawlerSearchProviders({
  config = {},
  defaultSearchTimeoutMs,
  resultLimit,
  throwIfAborted
} = {}) {
  if (!isCrawlerSearchProviderEnabled(config)) return [];
  return [createChromiumSearchProvider({
    baseUrl: crawlerSearchBaseUrl(config),
    defaultSearchTimeoutMs,
    resultLimit,
    language: config?.searchLanguage || config?.language || "zh-CN",
    categories: config?.searchCategories || "general",
    throwIfAborted
  })];
}

function createWebSearchProviders({
  config = {},
  apiKey = "",
  defaultSearchTimeoutMs,
  resultLimit,
  throwIfAborted
} = {}) {
  if (webSearchProviderName(config) !== "bocha") return [];
  return [createBochaProvider({
    apiKey,
    baseUrl: config.baseUrl || "https://api.bochaai.com/v1/web-search",
    defaultSearchTimeoutMs,
    resultLimit,
    throwIfAborted
  })];
}

function crawlerSearchBaseUrl(config = {}) {
  return typeof config === "string"
    ? config
    : config?.chromiumSearchBaseUrl || "http://127.0.0.1:8090";
}

function crawlerSearchProviderName() {
  return "chromium";
}

function isCrawlerSearchProviderEnabled(config = {}) {
  if (isDedicatedDirectSearch(config)) return false;
  return String(config?.enabled || "1") !== "0" && String(config?.chromiumSearchEnabled || "1") !== "0";
}

function isDedicatedDirectSearch(config = {}) {
  return String(config?.provider || "").trim().toLowerCase() === "bingdirect"
    || String(config?.scope || "").trim().toLowerCase() === "us_company_radar";
}

function webSearchProviderName(config = {}) {
  return String(config.provider || "deepseek").trim().toLowerCase() || "deepseek";
}

function webSearchProviderLabel(config = {}) {
  return webSearchProviderName(config) === "bocha" ? "Bocha Search" : "DeepSeek WebSearch";
}

function webSearchApiKey(config = {}, runtime = {}) {
  if (config.apiKey) return config.apiKey;
  return webSearchProviderName(config) === "bocha"
    ? runtime.webSearchApiKey || ""
    : runtime.webSearchApiKey || runtime.deepseekApiKey || "";
}

function shouldUseConfiguredSearchProvider(provider, config = {}) {
  if (!provider) return false;
  if (typeof provider.shouldUseConfiguredSearch === "function") {
    return Boolean(provider.shouldUseConfiguredSearch(config));
  }
  return false;
}

function configuredSearchProviderLabel(provider) {
  return provider?.label || provider?.providerLabel || "ConfiguredSearch";
}

function isConfiguredSearchNoise(provider, page = {}) {
  if (!provider || typeof provider.isSearchNoise !== "function") return false;
  return provider.isSearchNoise(page);
}

function normalizeConfiguredSearchProvider(provider) {
  if (!provider) return null;
  if (isSearchProvider(provider)) return provider;
  return {
    name: provider.name || provider.providerLabel || provider.label || "configured-search",
    label: provider.label || provider.providerLabel || "ConfiguredSearch",
    supportsQueryCheckpoint: provider.supportsQueryCheckpoint === true,
    shouldUseConfiguredSearch: (...args) => provider.shouldUseConfiguredSearch?.(...args),
    fetchConfiguredSearchResult: (...args) => provider.fetchConfiguredSearchResult?.(...args),
    fetchConfiguredSearchPages: (...args) => provider.fetchConfiguredSearchPages?.(...args),
    isSearchNoise: (...args) => provider.isSearchNoise?.(...args)
  };
}

module.exports = {
  configuredSearchProviderLabel,
  crawlerSearchBaseUrl,
  crawlerSearchProviderName,
  createCrawlerSearchProviders,
  createWebSearchProviders,
  isConfiguredSearchNoise,
  isCrawlerSearchProviderEnabled,
  normalizeConfiguredSearchProvider,
  shouldUseConfiguredSearchProvider,
  webSearchApiKey,
  webSearchProviderLabel,
  webSearchProviderName
};
