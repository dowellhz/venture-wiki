"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createIngestWorkerCrawlerRuntime } = require("../scripts/ingest-worker-crawler-runtime.js");
const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");

function fixture(overrides = {}) {
  const rootDir = overrides.rootDir || "/virtual/wiki";
  const runtimeOverrides = { ...overrides };
  delete runtimeOverrides.rootDir;
  const calls = { launch: 0, contextsClosed: 0, browserClosed: 0, crawl4aiClosed: 0 };
  const text = "Example builds industrial software for manufacturers. Its products support production planning and inventory management.";
  const browser = {
    isConnected: () => true,
    newContext: async () => ({
      newPage: async () => ({ goto: async () => ({ status: () => 200 }), waitForLoadState: async () => {},
        title: async () => "Example", content: async () => `<html><body>${text}</body></html>`,
        evaluate: async () => text, url: () => "https://example.com/company", close: async () => {} }),
      close: async () => { calls.contextsClosed += 1; }
    }),
    close: async () => { calls.browserClosed += 1; }
  };
  const browserType = { launch: async () => { calls.launch += 1; return browser; } };
  let pageRuntime;
  const runtime = createIngestWorkerCrawlerRuntime({
    ...runtimeOverrides, rootDir, appendAuditEvent: async () => {},
    lifecycle: { throwIfAborted: (signal) => signal?.throwIfAborted(), isAbortError: () => false,
      signalWithTimeout: (signal) => ({ signal, clear() {} }) },
    readPositiveIntEnv: (_name, fallback) => fallback,
    postgresWikiStore: { query: async () => { throw new Error("unexpected database access"); }, ensureSchema: async () => {} },
    webPageCorpusStore: {},
    playwrightBrowserType: browserType,
    createPageRuntime: (options) => {
      assert.equal(options.playwrightBrowserType, browserType);
      pageRuntime = createCrawlerPageRuntime(options);
      pageRuntime.browserClient.close = async () => { calls.crawl4aiClosed += 1; };
      return pageRuntime;
    }
  });
  return { runtime, pageRuntime, calls };
}

test("ingest worker injects Chromium into its actual extractor and reuses the browser", async () => {
  const { runtime, pageRuntime, calls } = fixture();
  assert.equal(calls.launch, 0);
  for (let index = 0; index < 2; index += 1) {
    const result = await pageRuntime.webContentExtractor.extractUrl("https://example.com/company");
    assert.equal(result.ok, true);
    assert.equal(result.engine, "playwright");
    assert.match(result.text, /industrial software/);
    assert.equal(result.infrastructureFailure, false);
  }
  assert.equal(calls.launch, 1);
  assert.equal(calls.contextsClosed, 2);
  await runtime.close();
  assert.equal(calls.browserClosed, 1);
  assert.equal(calls.crawl4aiClosed, 1);
});

test("closing an unused crawler does not launch Chromium", async () => {
  const { runtime, calls } = fixture();
  await runtime.close();
  assert.equal(calls.launch, 0);
  assert.equal(calls.browserClosed, 0);
  assert.equal(calls.crawl4aiClosed, 1);
});

test("crawler shutdown still closes the Python browser client after renderer cleanup fails", async () => {
  const { runtime, pageRuntime, calls } = fixture();
  pageRuntime.playwrightPageRenderer.close = async () => { throw new Error("cleanup failure"); };
  await assert.rejects(runtime.close(), /cleanup failure/);
  assert.equal(calls.crawl4aiClosed, 1);
});


test("repair research binds checkpoint revision to its frozen actual crawler config without credential churn", () => {
  const config = { crawler: { chromiumSearchUrl: "https://search.example/a" }, webSearch: { apiKey: "secret-1", model: "search" }, runtime: { provider: "chromium" }, model: { model: "analysis", apiKey: "model-1" } };
  const options = [];
  const { runtime, calls } = fixture({ readResearchConfig: () => config,
    createResearchCrawler: value => { options.push(value); return { marker: "crawler" }; } });
  const first = runtime.getRemediationResearchRuntime();
  assert.equal(runtime.getRemediationResearchRuntime(), first, "same config shares crawler backpressure and caches");
  config.webSearch.apiKey = "secret-2";
  config.model.apiKey = "model-2";
  const rotated = runtime.getRemediationResearchRuntime();
  assert.equal(rotated.checkpointRevision, first.checkpointRevision);
  assert.equal(options[0].getWebSearchConfig().apiKey, "secret-1");
  assert.equal(options[1].getWebSearchConfig().apiKey, "secret-2");
  config.crawler.chromiumSearchUrl = "https://search.example/b";
  assert.notEqual(runtime.getRemediationResearchRuntime().checkpointRevision, first.checkpointRevision);
  assert.equal(options[0].getCrawlerConfig().chromiumSearchUrl, "https://search.example/a");
  const mutable = options[0].getCrawlerConfig(); mutable.chromiumSearchUrl = "tampered";
  assert.equal(options[0].getCrawlerConfig().chromiumSearchUrl, "https://search.example/a");
  assert.equal(first.crawlerService.marker, "crawler");
  assert.equal(calls.launch, 0);
});

test("repair research checkpoint revision ignores deployment directory rotation", () => {
  const config = { crawler: { chromiumSearchUrl: "https://search.example/a" }, webSearch: {}, runtime: {}, model: {} };
  const first = fixture({ rootDir: "/releases/one", readResearchConfig: () => config }).runtime.getRemediationResearchRuntime();
  const second = fixture({ rootDir: "/releases/two", readResearchConfig: () => config }).runtime.getRemediationResearchRuntime();
  assert.equal(second.checkpointRevision, first.checkpointRevision);
});

test("person search revision follows public crawler config without credential churn", () => {
  const config = { crawler: { chromiumSearchUrl: "https://search.example/a" },
    webSearch: { apiKey: "secret-1", model: "search" }, runtime: { provider: "chromium" },
    model: { model: "analysis", apiKey: "model-1" } };
  const { runtime } = fixture({ readResearchConfig: () => config });
  const first = runtime.getPersonSearchRuntimeRevision();
  config.webSearch.apiKey = "secret-2";
  config.model.apiKey = "model-2";
  assert.equal(runtime.getPersonSearchRuntimeRevision(), first);
  config.crawler.chromiumSearchUrl = "https://search.example/b";
  assert.notEqual(runtime.getPersonSearchRuntimeRevision(), first);
});
