const assert = require("node:assert/strict");
const test = require("node:test");

const {
  getChromiumSearchConfig,
  getEffectiveChromiumSearchConfig
} = require("../shared/runtime-config/chromium-search-config.js");
const { normalizeRuntimeConfigUpdates } = require("../shared/runtime-config/config-update-normalizers.js");

test("editable Chromium Search config reflects only explicit environment values", () => {
  assert.deepEqual(getChromiumSearchConfig({}), {
    baseUrl: "",
    bingBaseUrl: "",
    braveBaseUrl: "",
    startpageBaseUrl: "",
    defaultEngines: "",
    engineConfig: "",
    defaultLanguage: "",
    defaultCategories: "",
    timeoutMs: "",
    maxAttempts: "",
    maxResults: "",
    adminTokenConfigured: false,
    adminTokenMask: ""
  });
  const effective = getEffectiveChromiumSearchConfig({ CHROMIUM_SEARCH_PORT: "9191" });
  assert.equal(effective.baseUrl, "http://127.0.0.1:9191");
  assert.equal(effective.defaultLanguage, "zh-CN");
  assert.equal(effective.defaultEngines, "bing,brave");
  assert.equal(effective.maxResults, 20);
});

test("runtime update normalizes Chromium Search settings", () => {
  const updates = normalizeRuntimeConfigUpdates({
    chromiumSearch: {
      baseUrl: "http://127.0.0.1:8090/search?q=x",
      bingBaseUrl: "https://www.bing.com/search",
      braveBaseUrl: "https://search.brave.com/search",
      startpageBaseUrl: "https://www.startpage.com/sp/search",
      defaultEngines: "brave,bing,invalid",
      engineConfig: { bing: { enabled: true, defaultEnabled: true, weight: "1.2", timeoutMs: "12000", maxConcurrency: "2", minimumIntervalMs: "500" }, invalid: { enabled: true } },
      defaultLanguage: "en-US",
      defaultCategories: "general,news,invalid",
      timeoutMs: "999999",
      maxAttempts: "0",
      maxResults: "12"
    }
  });
  assert.equal(updates.CHROMIUM_SEARCH_BASE_URL, "http://127.0.0.1:8090");
  assert.equal(updates.CHROMIUM_SEARCH_BING_BASE_URL, "https://www.bing.com");
  assert.equal(updates.CHROMIUM_SEARCH_BRAVE_BASE_URL, "https://search.brave.com");
  assert.equal(updates.CHROMIUM_SEARCH_STARTPAGE_BASE_URL, "https://www.startpage.com");
  assert.equal(updates.CHROMIUM_SEARCH_DEFAULT_ENGINES, "brave,bing");
  assert.equal(updates.CHROMIUM_SEARCH_ENGINE_CONFIG, '{"bing":{"enabled":true,"defaultEnabled":true,"weight":1.2,"timeoutMs":12000,"maxConcurrency":2,"minimumIntervalMs":500}}');
  assert.equal(updates.CHROMIUM_SEARCH_DEFAULT_LANGUAGE, "en-US");
  assert.equal(updates.CHROMIUM_SEARCH_DEFAULT_CATEGORIES, "general,news");
  assert.equal(updates.CHROMIUM_SEARCH_TIMEOUT_MS, "60000");
  assert.equal(updates.CHROMIUM_SEARCH_MAX_ATTEMPTS, "1");
  assert.equal(updates.CHROMIUM_SEARCH_MAX_RESULTS, "12");
});
