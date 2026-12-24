#!/usr/bin/env node

import playwright from "playwright";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import browserRuntimeModule from "../browser-search/chromium-browser-runtime.js";
import cdpBrowserRuntimeModule from "../browser-search/cdp-browser-runtime.js";
import fallbackBrowserRuntimeModule from "../browser-search/fallback-browser-runtime.js";
import bingEngineModule from "../browser-search/bing-browser-search-engine.js";
import braveEngineModule from "../browser-search/brave-browser-search-engine.js";
import startpageEngineModule from "../browser-search/startpage-browser-search-engine.js";
import circuitBreakerModule from "../browser-search/search-engine-circuit-breaker.js";
import protectedEngineModule from "../browser-search/circuit-protected-search-engine.js";
import executionPolicyModule from "../browser-search/search-engine-execution-policy.js";
import searchServiceModule from "../browser-search/chromium-search-service.js";
import httpServerModule from "../browser-search/chromium-search-http-server.js";
import runtimeSettingsModule from "../browser-search/chromium-search-runtime-settings.js";
import metricsModule from "../browser-search/search-metrics-service.js";
import cacheModule from "../browser-search/search-result-cache.js";
import tokenCacheModule from "../browser-search/search-engine-token-cache.js";
import inflightModule from "../browser-search/inflight-search-registry.js";
import autocompleteProviderModule from "../browser-search/http-autocomplete-provider.js";
import autocompleteServiceModule from "../browser-search/autocomplete-service.js";
import loggerModule from "../shared/logger.js";
import runtimeConfigModule from "../shared/runtime-config.js";

const { chromium } = playwright;
const { createChromiumBrowserRuntime } = browserRuntimeModule;
const { createCdpBrowserRuntime, normalizeCdpEndpoint } = cdpBrowserRuntimeModule;
const { createFallbackBrowserRuntime } = fallbackBrowserRuntimeModule;
const { createBingBrowserSearchEngine } = bingEngineModule;
const { createBraveBrowserSearchEngine } = braveEngineModule;
const { createStartpageBrowserSearchEngine } = startpageEngineModule;
const { createSearchEngineCircuitBreaker } = circuitBreakerModule;
const { createCircuitProtectedSearchEngine } = protectedEngineModule;
const { createSearchEngineExecutionPolicy } = executionPolicyModule;
const { createChromiumSearchService } = searchServiceModule;
const { createChromiumSearchHttpServer } = httpServerModule;
const { createChromiumSearchRuntimeSettings } = runtimeSettingsModule;
const { createSearchMetricsService } = metricsModule;
const { createSearchResultCache } = cacheModule;
const { createSearchEngineTokenCache } = tokenCacheModule;
const { createInflightSearchRegistry } = inflightModule;
const { createDefaultAutocompleteProviders } = autocompleteProviderModule;
const { createAutocompleteService } = autocompleteServiceModule;
const { createLogger } = loggerModule;
const { loadEnvFile } = runtimeConfigModule;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function createChromiumSearchApplication({ env = process.env, chromiumImpl = chromium } = {}) {
  const config = readConfig(env);
  const logger = createLogger({ name: "chromium-search", level: config.logLevel });
  const tokenCache = createSearchEngineTokenCache({
    policies: config.tokenPolicies
  });
  const chromiumBrowserRuntime = createChromiumBrowserRuntime({
    chromium: chromiumImpl,
    launchOptions: compactObject({
      headless: config.headless,
      channel: config.channel,
      executablePath: config.executablePath,
      proxy: config.proxyServer ? { server: config.proxyServer } : undefined,
      args: ["--disable-dev-shm-usage"]
    }),
    contextOptions: {
      viewport: { width: 1440, height: 1000 },
      colorScheme: "light",
      timezoneId: config.timezone,
      userAgent: config.userAgent
    },
    maxConcurrentContexts: config.maxConcurrentContexts,
    maxQueuedContexts: config.maxQueuedContexts,
    tokenCache,
    logger
  });
  const lightpandaBrowserRuntime = config.lightpandaCdpUrl
    ? createCdpBrowserRuntime({
      browserType: chromiumImpl,
      endpoint: config.lightpandaCdpUrl,
      connectOptions: { timeout: config.lightpandaConnectTimeoutMs },
      contextOptions: {
        viewport: { width: 1440, height: 1000 },
        timezoneId: config.timezone
      },
      maxConcurrentContexts: config.lightpandaMaxConcurrentContexts,
      maxQueuedContexts: config.maxQueuedContexts,
      tokenCache,
      logger
    })
    : null;
  const browserRuntime = lightpandaBrowserRuntime
    ? createFallbackBrowserRuntime({
      primary: lightpandaBrowserRuntime,
      fallback: chromiumBrowserRuntime,
      logger
    })
    : chromiumBrowserRuntime;
  const bing = createBingBrowserSearchEngine({
    browserRuntime,
    baseUrl: config.bingBaseUrl,
    timeoutMs: config.timeoutMs,
    maxAttempts: config.maxAttempts,
    logger
  });
  const brave = createBraveBrowserSearchEngine({
    browserRuntime: chromiumBrowserRuntime,
    baseUrl: config.braveBaseUrl,
    timeoutMs: config.timeoutMs,
    maxAttempts: config.maxAttempts,
    logger
  });
  const startpage = createStartpageBrowserSearchEngine({
    browserRuntime: chromiumBrowserRuntime,
    baseUrl: config.startpageBaseUrl,
    timeoutMs: config.timeoutMs,
    maxAttempts: config.maxAttempts,
    logger
  });
  const engines = [bing, brave, startpage].map((engine) => createCircuitProtectedSearchEngine({
    engine,
    circuitBreaker: createSearchEngineCircuitBreaker({ engine: engine.name, enabled: config.circuitBreakerEnabled, logger }),
    executionPolicy: createSearchEngineExecutionPolicy({
      engine: engine.name,
      maxConcurrency: config.engineConfig[engine.name]?.maxConcurrency || 1,
      minimumIntervalMs: config.engineConfig[engine.name]?.minimumIntervalMs || 0
    })
  }));
  const metrics = createSearchMetricsService({ engines: engines.map((engine) => engine.name) });
  const resultCache = config.cacheEnabled
    ? createSearchResultCache({ maxEntries: config.cacheMaxEntries, ttlMs: config.cacheTtlMs, emptyTtlMs: config.cacheEmptyTtlMs })
    : null;
  const inflightRegistry = createInflightSearchRegistry({ maxEntries: config.inflightMaxEntries });
  const autocompleteCache = createSearchResultCache({ maxEntries: config.autocompleteCacheMaxEntries, ttlMs: 60000, emptyTtlMs: 10000 });
  const autocompleteService = createAutocompleteService({
    providers: createDefaultAutocompleteProviders({ timeoutMs: config.autocompleteTimeoutMs, userAgent: config.userAgent }),
    defaultProviders: config.autocompleteProviders,
    cache: autocompleteCache,
    minQueryLength: config.autocompleteMinQueryLength
  });
  const searchService = createChromiumSearchService({
    engines,
    maxResults: config.maxResults,
    defaultEngines: config.defaultEngines,
    engineConfig: config.engineConfig,
    requestTimeoutMs: config.requestTimeoutMs,
    rankingMode: config.rankingMode,
    engineWeights: config.engineWeights,
    maxResultsPerHost: config.maxResultsPerHost,
    metrics,
    resultCache,
    inflightRegistry
  });
  const runtimeSettings = createChromiumSearchRuntimeSettings({
    initialSettings: config,
    applySettings: (settings) => {
      bing.updateConfig(settings);
      brave.updateConfig(settings);
      startpage.updateConfig(settings);
      searchService.updateConfig(settings);
    }
  });
  const server = createChromiumSearchHttpServer({ searchService, autocompleteService, browserRuntime, runtimeSettings, adminToken: config.adminToken, logger });
  return {
    autocompleteService,
    browserRuntime,
    chromiumBrowserRuntime,
    lightpandaBrowserRuntime,
    config,
    inflightRegistry,
    logger,
    metrics,
    resultCache,
    runtimeSettings,
    searchService,
    server,
    tokenCache
  };
}

export function startChromiumSearchServer(options = {}) {
  const application = createChromiumSearchApplication(options);
  const { browserRuntime, config, logger, server } = application;
  let shuttingDown = false;
  server.listen(config.port, config.host, () => logger.info(`Listening on http://${config.host}:${config.port}`));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info(`Received ${signal}; shutting down`);
      server.close();
      await browserRuntime.close().catch((error) => logger.warn("Browser shutdown failed", error));
      process.exit(0);
    });
  }
  return application;
}

export async function startChromiumSearchFromEnv({ envFile = path.join(repoRoot, ".env"), env = process.env, chromiumImpl = chromium } = {}) {
  await loadEnvFile(envFile);
  return startChromiumSearchServer({ env, chromiumImpl });
}

export function readConfig(env = {}) {
  return {
    host: String(env.CHROMIUM_SEARCH_HOST || "127.0.0.1").trim(),
    port: positiveInt(env.CHROMIUM_SEARCH_PORT, 8090),
    headless: String(env.CHROMIUM_SEARCH_HEADLESS || "1") !== "0",
    channel: String(env.CHROMIUM_SEARCH_CHANNEL || "").trim(),
    executablePath: String(env.CHROMIUM_SEARCH_EXECUTABLE_PATH || "").trim(),
    lightpandaCdpUrl: normalizeCdpEndpoint(env.CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL),
    lightpandaConnectTimeoutMs: positiveInt(env.CHROMIUM_SEARCH_LIGHTPANDA_CONNECT_TIMEOUT_MS, 3000),
    lightpandaMaxConcurrentContexts: positiveInt(env.CHROMIUM_SEARCH_LIGHTPANDA_MAX_CONCURRENT_CONTEXTS, 1),
    proxyServer: String(env.CHROMIUM_SEARCH_PROXY_SERVER || "").trim(),
    bingBaseUrl: String(env.CHROMIUM_SEARCH_BING_BASE_URL || "https://www.bing.com").trim(),
    braveBaseUrl: String(env.CHROMIUM_SEARCH_BRAVE_BASE_URL || "https://search.brave.com").trim(),
    startpageBaseUrl: String(env.CHROMIUM_SEARCH_STARTPAGE_BASE_URL || "https://www.startpage.com").trim(),
    defaultEngines: String(env.CHROMIUM_SEARCH_DEFAULT_ENGINES || "bing,brave").trim(),
    engineConfig: parseEngineConfig(env.CHROMIUM_SEARCH_ENGINE_CONFIG),
    defaultLanguage: String(env.CHROMIUM_SEARCH_DEFAULT_LANGUAGE || "zh-CN").trim(),
    defaultCategories: String(env.CHROMIUM_SEARCH_DEFAULT_CATEGORIES || "general").trim(),
    timeoutMs: positiveInt(env.CHROMIUM_SEARCH_TIMEOUT_MS, 15000),
    maxAttempts: positiveInt(env.CHROMIUM_SEARCH_MAX_ATTEMPTS, 2),
    maxResults: positiveInt(env.CHROMIUM_SEARCH_MAX_RESULTS, 20),
    maxConcurrentContexts: positiveInt(env.CHROMIUM_SEARCH_MAX_CONCURRENT_CONTEXTS, 2),
    maxQueuedContexts: positiveInt(env.CHROMIUM_SEARCH_MAX_QUEUED_CONTEXTS, 20),
    requestTimeoutMs: positiveInt(env.CHROMIUM_SEARCH_REQUEST_TIMEOUT_MS, 35000),
    circuitBreakerEnabled: String(env.CHROMIUM_SEARCH_CIRCUIT_BREAKER_ENABLED || "1") !== "0",
    cacheEnabled: String(env.CHROMIUM_SEARCH_CACHE_ENABLED || "1") !== "0",
    cacheMaxEntries: positiveInt(env.CHROMIUM_SEARCH_CACHE_MAX_ENTRIES, 200),
    cacheTtlMs: positiveInt(env.CHROMIUM_SEARCH_CACHE_TTL_MS, 180000),
    cacheEmptyTtlMs: positiveInt(env.CHROMIUM_SEARCH_CACHE_EMPTY_TTL_MS, 30000),
    tokenPolicies: parseTokenPolicies(env.CHROMIUM_SEARCH_TOKEN_POLICIES),
    inflightMaxEntries: positiveInt(env.CHROMIUM_SEARCH_INFLIGHT_MAX_ENTRIES, 100),
    autocompleteProviders: String(env.CHROMIUM_SEARCH_AUTOCOMPLETE_PROVIDERS || "bing,brave,startpage").trim(),
    autocompleteTimeoutMs: boundedInt(env.CHROMIUM_SEARCH_AUTOCOMPLETE_TIMEOUT_MS, 500, 300, 500),
    autocompleteMinQueryLength: positiveInt(env.CHROMIUM_SEARCH_AUTOCOMPLETE_MIN_QUERY_LENGTH, 2),
    autocompleteCacheMaxEntries: positiveInt(env.CHROMIUM_SEARCH_AUTOCOMPLETE_CACHE_MAX_ENTRIES, 300),
    rankingMode: String(env.CHROMIUM_SEARCH_RANKING_MODE || "interleave").trim().toLowerCase() === "rrf" ? "rrf" : "interleave",
    engineWeights: parsePositiveNumberMap(env.CHROMIUM_SEARCH_ENGINE_WEIGHTS),
    maxResultsPerHost: positiveInt(env.CHROMIUM_SEARCH_MAX_RESULTS_PER_HOST, 3),
    timezone: String(env.CHROMIUM_SEARCH_TIMEZONE || "Asia/Shanghai").trim(),
    userAgent: String(env.CHROMIUM_SEARCH_USER_AGENT || "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36").trim(),
    logLevel: String(env.CHROMIUM_SEARCH_LOG_LEVEL || "info").trim(),
    adminToken: String(env.CHROMIUM_SEARCH_ADMIN_TOKEN || "")
  };
}

function parseTokenPolicies(value) {
  const defaults = {
    bing: { allowedCookieNames: ["MUID", "MUIDB"], allowedDomains: ["bing.com"], ttlMs: 900000 },
    brave: { allowedCookieNames: ["__cf_bm"], allowedDomains: ["brave.com"], ttlMs: 600000 },
    startpage: { allowedCookieNames: ["__cf_bm"], allowedDomains: ["startpage.com"], ttlMs: 600000 }
  };
  if (!String(value || "").trim()) return defaults;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : defaults;
  } catch {
    return defaults;
  }
}

function compactObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== "" && item !== undefined));
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function boundedInt(value, fallback, min, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function parsePositiveNumberMap(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).map(([key, weight]) => [String(key).trim().toLowerCase(), Number(weight)]).filter(([key, weight]) => key && Number.isFinite(weight) && weight > 0));
  } catch {
    return {};
  }
}

function parseEngineConfig(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startChromiumSearchFromEnv().catch((error) => {
    process.stderr.write(`${error?.stack || error?.message || error}\n`);
    process.exit(1);
  });
}
