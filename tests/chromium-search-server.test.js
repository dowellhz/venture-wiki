"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("Chromium search startup uses a Chrome user agent and multi-engine defaults", async () => {
  const { readConfig } = await import("../scripts/chromium-search-server.mjs");
  const defaults = readConfig({});
  assert.match(defaults.userAgent, /Chrome\/\d+/);
  assert.doesNotMatch(defaults.userAgent, /HeadlessChrome/);
  assert.equal(defaults.defaultEngines, "bing,brave");
  assert.equal(defaults.startpageBaseUrl, "https://www.startpage.com");
  assert.equal(defaults.maxQueuedContexts, 20);
  assert.equal(defaults.requestTimeoutMs, 35000);
  assert.equal(defaults.circuitBreakerEnabled, true);
  assert.equal(defaults.rankingMode, "interleave");
  assert.deepEqual(defaults.engineWeights, {});
  assert.equal(defaults.maxResultsPerHost, 3);
  assert.deepEqual(defaults.engineConfig, {});
  assert.equal(defaults.cacheMaxEntries, 200);
  assert.equal(defaults.cacheEnabled, true);
  assert.equal(defaults.cacheTtlMs, 180000);
  assert.equal(defaults.cacheEmptyTtlMs, 30000);
  assert.equal(defaults.inflightMaxEntries, 100);
  assert.equal(defaults.autocompleteProviders, "bing,brave,startpage");
  assert.equal(defaults.autocompleteTimeoutMs, 500);
  assert.equal(defaults.autocompleteMinQueryLength, 2);
  assert.equal(defaults.autocompleteCacheMaxEntries, 300);
  assert.equal(readConfig({ CHROMIUM_SEARCH_CACHE_ENABLED: "0" }).cacheEnabled, false);
  assert.equal(readConfig({ CHROMIUM_SEARCH_CIRCUIT_BREAKER_ENABLED: "0" }).circuitBreakerEnabled, false);
  const custom = readConfig({ CHROMIUM_SEARCH_USER_AGENT: "Custom Chrome", CHROMIUM_SEARCH_DEFAULT_ENGINES: "brave" });
  assert.equal(custom.userAgent, "Custom Chrome");
  assert.equal(custom.defaultEngines, "brave");
});

test("Chromium search accepts only loopback Lightpanda CDP endpoints", async () => {
  const { readConfig } = await import("../scripts/chromium-search-server.mjs");
  const local = readConfig({
    CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL: "http://127.0.0.1:9222/",
    CHROMIUM_SEARCH_LIGHTPANDA_CONNECT_TIMEOUT_MS: "4500",
    CHROMIUM_SEARCH_LIGHTPANDA_MAX_CONCURRENT_CONTEXTS: "1"
  });
  assert.equal(local.lightpandaCdpUrl, "http://127.0.0.1:9222");
  assert.equal(local.lightpandaConnectTimeoutMs, 4500);
  assert.equal(local.lightpandaMaxConcurrentContexts, 1);
  assert.equal(readConfig({
    CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL: "https://remote.example:9222"
  }).lightpandaCdpUrl, "");
});

test("Chromium search wires Lightpanda only to Bing and keeps Chromium as fallback", async () => {
  const { createChromiumSearchApplication } = await import("../scripts/chromium-search-server.mjs");
  const chromiumImpl = {
    launch: async () => ({ close: async () => {} }),
    connectOverCDP: async () => ({ close: async () => {} })
  };
  const application = createChromiumSearchApplication({
    env: {
      CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL: "http://127.0.0.1:9222",
      CHROMIUM_SEARCH_DEFAULT_ENGINES: "bing"
    },
    chromiumImpl
  });
  assert.ok(application.lightpandaBrowserRuntime);
  assert.equal(application.searchService.engines.get("bing").engine.browserRuntime, application.browserRuntime);
  assert.equal(application.searchService.engines.get("brave").engine.browserRuntime, application.chromiumBrowserRuntime);
  assert.equal(application.searchService.engines.get("startpage").engine.browserRuntime, application.chromiumBrowserRuntime);
  assert.equal(application.browserRuntime.status().provider, "primary-with-fallback");
  await application.browserRuntime.close();
});
