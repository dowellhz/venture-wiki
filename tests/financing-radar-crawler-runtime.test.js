"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingRadarCrawlerRuntime } = require("../radar-company/financing-radar-crawler-runtime.js");

function fixture() {
  const config = {
    crawler: { provider: "chromium", chromiumSearchBaseUrl: "https://search.example", searchLanguage: "zh-CN" },
    web: { model: "search-a", apiKeyConfigured: true },
    model: { model: "audit-a", apiKeyConfigured: true },
    runtime: { searchLimits: {} }, env: {}, secret: "first-key"
  };
  let builds = 0;
  const withSecret = value => Object.defineProperty({ ...value }, "apiKey", { value: config.secret });
  const get = createFinancingRadarCrawlerRuntime({
    rootDir: "/unused", stateStore: { appendAuditEvent: async () => {} },
    getCrawlerConfig: () => config.crawler,
    getWebSearchConfig: () => withSecret(config.web),
    getModelConfig: () => withSecret(config.model),
    getCrawlerRuntimeConfig: () => config.runtime,
    getRuntimeEnvValue: key => config.env[key],
    createStructuredJsonModelService: options => options,
    createCrawlerPageRuntime: options => ({ pageContentAiAuditService: options.structuredJsonModelService }),
    createCrawlerService: options => { builds++; return options; }
  });
  return { get, config, builds: () => builds };
}

test("scan crawler captures one immutable configuration generation while later scans adopt changes", async () => {
  const { get, config, builds } = fixture();
  const firstPromise = get();
  config.web.model = "search-b";
  const first = await firstPromise;
  assert.equal(first.crawlerService.getWebSearchConfig().model, "search-a");
  const second = await get();
  assert.notEqual(first.checkpointRevision, second.checkpointRevision);
  assert.equal(second.crawlerService.getWebSearchConfig().model, "search-b");
  assert.equal(await get(), second);
  assert.equal(builds(), 2);
  config.crawler.chromiumSearchBaseUrl = "https://replacement.example";
  const third = await get();
  assert.notEqual(third.checkpointRevision, second.checkpointRevision);
  assert.equal(first.crawlerService.getCrawlerConfig().chromiumSearchBaseUrl, "https://search.example");
});

test("credential rotation refreshes the client without invalidating compatible saved content", async () => {
  const { get, config } = fixture();
  const first = await get();
  assert.equal(first.crawlerService.getWebSearchConfig().apiKey, "first-key");
  config.secret = "replacement-key";
  const second = await get();
  assert.notEqual(first, second);
  assert.equal(first.checkpointRevision, second.checkpointRevision);
  assert.equal(second.crawlerService.getWebSearchConfig().apiKey, "replacement-key");
  assert.match(second.checkpointRevision, /^[a-f0-9]{64}$/);
  assert.equal(first.crawlerService.getWebSearchConfig().apiKey, "first-key");
});

test("page audit model and actual fetch limits participate in search compatibility", async () => {
  const { get, config } = fixture();
  let previous = await get();
  for (const change of [
    () => { config.model.model = "audit-b"; },
    () => { config.env.FINANCING_RADAR_MAX_HYDRATED_PAGES = "10"; },
    () => { config.runtime.searchLimits.maxPageHtmlChars = "500000"; }
  ]) {
    change();
    const current = await get();
    assert.notEqual(current.checkpointRevision, previous.checkpointRevision);
    previous = current;
  }
  assert.equal(previous.crawlerService.pageContentAiAuditService.getModelConfig().model, "audit-b");
  assert.equal(previous.crawlerService.searchLimits.maxHydratedPages, 10);
  assert.equal(previous.crawlerService.crawlerRuntimeConfig().searchLimits.maxPageHtmlChars, "500000");
});
