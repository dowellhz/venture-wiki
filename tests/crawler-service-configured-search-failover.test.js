"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createConfiguredCrawlerService: createService,
  createUsConfiguredSearchProvider,
  withMockedFetch
} = require("./helpers/crawler-configured-search-fixtures.js");

test("configured search keeps /prep-style results when Chromium returns HTTP 403", async () => {
  const events = [];
  const calls = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return { ok: false, status: 403 };
    }
    if (value === "https://api.deepseek.test/anthropic/v1/messages") {
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: "text",
            text: JSON.stringify([{
              title: "Example AI company profile",
              url: "https://example.com/company-profile",
              snippet: "Example AI develops enterprise software and recently raised funding."
            }])
          }],
          usage: {}
        })
      };
    }
    if (value === "https://example.com/company-profile") {
      return {
        ok: true,
        text: async () => "<html><title>Example AI company profile</title><article>Example AI develops enterprise software and recently raised funding.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  }, async () => {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "chromium",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090",
        startupSiteEnabled: "0"
      }),
      getWebSearchConfig: () => ({
        enabled: "1",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        baseUrl: "https://api.deepseek.test/anthropic/v1/messages",
        tool: "web_search_20250305",
        maxUses: 1,
        apiKey: "test-key"
      }),
      appendAuditEvent: async (event, payload) => events.push({ event, payload }),
      webContentExtractor: null
    });

    const result = await service.fetchConfiguredSearchInfo("Example AI", [
      { key: "company", section: "company", query: "Example AI company profile funding" }
    ], { searchCheckpoint: { run: (_input, action) => action() } });

    assert.equal(result.queryResumeSupported, true);
    assert.deepEqual(result.urls, ["https://example.com/company-profile"]);
    assert.match(result.sourceText, /recently raised funding/);
    assert.deepEqual(result.providers, ["Chromium Search", "DeepSeek WebSearch"]);
    assert.deepEqual(result.resultProviders, ["DeepSeek WebSearch"]);
    assert.equal(result.providerFailures.length, 0);
    assert.ok(result.providerWarnings.length > 0);
    assert.equal(typeof result.providerWarnings[0].code, "string");
    assert.match(result.providerWarnings[0].message, /403/);
    assert.deepEqual(result.providerWarnings[0].recoveredBy, ["DeepSeek WebSearch"]);
    assert.ok(calls.some(value => value === "https://api.deepseek.test/anthropic/v1/messages"));
    const failover = events.find(({ event }) => event === "crawler.search_provider_failover.success");
    assert.ok(failover);
    assert.equal(failover.payload.triggers[0].provider, "Chromium Search");
    assert.equal(failover.payload.triggers[0].statusCode, 403);
    assert.deepEqual(failover.payload.fallbackProviders, ["DeepSeek WebSearch"]);
  });
});

test("configured search reports only executed providers when Chromium has usable pages", async () => {
  const events = [];
  const calls = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return {
        ok: true,
        json: async () => ({
          results: [{
            url: "https://example.com/chromium-result",
            title: "Example AI funding",
            content: "Example AI completed a financing round."
          }]
        })
      };
    }
    if (value === "https://example.com/chromium-result") {
      return {
        ok: true,
        text: async () => "<html><title>Example AI funding</title><article>Example AI completed a financing round.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  }, async () => {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "chromium",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090",
        startupSiteEnabled: "0"
      }),
      getWebSearchConfig: () => ({
        enabled: "1",
        provider: "deepseek",
        baseUrl: "https://api.deepseek.test/anthropic/v1/messages",
        apiKey: "test-key"
      }),
      appendAuditEvent: async (event, payload) => events.push({ event, payload }),
      webContentExtractor: null
    });

    const result = await service.fetchConfiguredSearchInfo("Example AI", [{
      key: "funding",
      query: "Example AI funding"
    }]);

    assert.deepEqual(result.providers, ["Chromium Search"]);
    assert.deepEqual(result.resultProviders, ["Chromium Search"]);
    assert.equal(calls.some(value => value === "https://api.deepseek.test/anthropic/v1/messages"), false);
    const success = events.find(({ event }) => event === "crawler.configured_search.success");
    assert.deepEqual(success.payload.providers, ["Chromium Search"]);
    assert.deepEqual(success.payload.resultProviders, ["Chromium Search"]);
  });
});

test("US configured search falls back from BingDirect HTTP 403 without losing the query", async () => {
  const events = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    if (value.startsWith("https://cn.bing.com/search")) {
      return { ok: false, status: 403, text: async () => "" };
    }
    if (value === "https://api.deepseek.test/anthropic/v1/messages") {
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: "text",
            text: JSON.stringify([{
              title: "US Example company",
              url: "https://example.com/us-company",
              snippet: "US Example builds industrial software for energy operators."
            }])
          }],
          usage: {}
        })
      };
    }
    if (value === "https://example.com/us-company") {
      return {
        ok: true,
        text: async () => "<html><title>US Example company</title><article>US Example builds industrial software for energy operators.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  }, async () => {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        directBingBaseUrls: ["https://cn.bing.com"]
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider({
        appendAuditEvent: async (event, payload) => events.push({ event, payload })
      }),
      getWebSearchConfig: () => ({
        enabled: "1",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        baseUrl: "https://api.deepseek.test/anthropic/v1/messages",
        tool: "web_search_20250305",
        maxUses: 1,
        apiKey: "test-key"
      }),
      appendAuditEvent: async (event, payload) => events.push({ event, payload }),
      webContentExtractor: null
    });

    const result = await service.fetchConfiguredSearchInfo("US Example", [
      { key: "profile", section: "company_profile", query: "US Example company profile" }
    ]);

    assert.deepEqual(result.urls, ["https://example.com/us-company"]);
    assert.deepEqual(result.providers, ["BingDirect", "DeepSeek WebSearch"]);
    const failover = events.find(({ event }) => event === "crawler.search_provider_failover.success");
    assert.ok(failover);
    assert.equal(failover.payload.triggers[0].provider, "BingDirect");
    assert.equal(failover.payload.triggers[0].statusCode, 403);
  });
});

test("fetchConfiguredSearchInfo filters noisy direct Bing pages for US radar", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.startsWith("http://127.0.0.1")) {
      throw new Error("US radar should not call local search");
    }
    if (value.startsWith("https://cn.bing.com/search")) {
      return {
        ok: true,
        text: async () => '<html><body><ol><li class="b_algo"><a href="https://zhidao.baidu.com/question/1">无关中文页面</a></li><li class="b_algo"><a href="https://www.qcc.com/">企查查</a></li><li class="b_algo"><a href="https://example.com/appsflyer-funding">AppsFlyer funding</a></li></ol></body></html>'
      };
    }
    if (value === "https://example.com/appsflyer-funding") {
      return {
        ok: true,
        text: async () => "<html><title>AppsFlyer funding</title><article>AppsFlyer raised funding from investors.</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        searchLanguage: "en-US",
        searchCategories: "general,news"
      }),
      configuredSearchProvider: createUsConfiguredSearchProvider(),
      webContentExtractor: {
        extract: async ({ url }) => ({
          ok: true,
          engine: "readability",
          title: url,
          text: url.includes("appsflyer") ? "AppsFlyer raised funding from investors." : "无关内容",
          markdown: url.includes("appsflyer") ? "AppsFlyer raised funding from investors." : "无关内容"
        })
      }
    });

    const result = await service.fetchConfiguredSearchInfo("AppsFlyer", [
      { section: "融资", query: "\"AppsFlyer\" funding" }
    ]);

    assert.ok(calls.some((url) => url.startsWith("https://cn.bing.com/search") && url.includes("ensearch=1")));
    assert.equal(calls.some((url) => url.startsWith("http://127.0.0.1")), false);
    assert.equal(result.urls.some(value => value === "https://zhidao.baidu.com/question/1"), false);
    assert.equal(result.urls.some(value => value === "https://www.qcc.com/"), false);
    assert.ok(result.urls.some(value => value === "https://example.com/appsflyer-funding"));
  } finally {
    global.fetch = originalFetch;
  }
});

test("US scoped search stays disabled without its injected BingDirect provider", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (["https://cn.bing.com", "https://www.bing.com"].includes(new URL(value).origin)) {
      throw new Error("generic crawler should not call US BingDirect");
    }
    if (value.startsWith("http://127.0.0.1")) {
      return {
        ok: true,
        json: async () => ({
          results: [{ url: "https://example.com/company-news", title: "Company news", content: "Company raised funding." }]
        })
      };
    }
    if (value === "https://example.com/company-news") {
      return {
        ok: true,
        text: async () => "<html><title>Company news</title><article>Company raised funding.</article></html>"
      };
    }
    return { ok: true, text: async () => "<html></html>" };
  };

  try {
    const service = createService({
      getCrawlerConfig: () => ({
        provider: "BingDirect",
        scope: "us_company_radar",
        startupSiteEnabled: "0",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090"
      }),
      webContentExtractor: {
        extract: async () => ({
          ok: true,
          engine: "readability",
          title: "Company news",
          text: "Company raised funding.",
          markdown: "Company raised funding."
        })
      }
    });

    const result = await service.fetchConfiguredSearchInfo("Company", [
      { section: "融资", query: "Company funding" }
    ]);

    assert.equal(calls.some((url) => url.startsWith("http://127.0.0.1")), false);
    assert.equal(calls.some((url) => ["https://cn.bing.com", "https://www.bing.com"].includes(new URL(url).origin)), false);
    assert.deepEqual(result.providers, []);
  } finally {
    global.fetch = originalFetch;
  }
});
