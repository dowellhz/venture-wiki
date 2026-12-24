const assert = require("node:assert/strict");
const test = require("node:test");

const { createChromiumSearchService, shouldCacheResult } = require("../browser-search/chromium-search-service.js");
const { createSearchMetricsService } = require("../browser-search/search-metrics-service.js");
const { createSearchResultCache } = require("../browser-search/search-result-cache.js");
const { createInflightSearchRegistry } = require("../browser-search/inflight-search-registry.js");

test("chromium search service aggregates categories and deduplicates tracking URLs", async () => {
  const calls = [];
  const service = createChromiumSearchService({
    engines: [{
      name: "bing",
      search: async (input) => {
        calls.push(input.category);
        return {
          results: [{
            url: input.category === "news" ? "https://example.com/a?utm_source=news" : "https://example.com/a",
            title: "A",
            content: input.category === "news" ? "longer content" : "short",
            engines: ["bing"]
          }],
          suggestions: ["related"]
        };
      }
    }],
    now: (() => { let value = 100; return () => value += 5; })()
  });

  const result = await service.search({ query: "test", categories: "general,news", limit: 10 });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.sort(), ["general", "news"]);
  assert.equal(result.payload.results.length, 1);
  assert.equal(result.payload.results[0].content, "longer content");
  assert.deepEqual(result.payload.suggestions, ["related"]);
  assert.deepEqual(result.payload.unresponsive_engines, []);
});

test("chromium search service reports partial and total engine failures", async () => {
  const service = createChromiumSearchService({
    engines: [{
      name: "bing",
      search: async ({ category }) => {
        if (category === "news") throw new Error("news blocked");
        return { results: [{ url: "https://example.com", title: "Example" }] };
      }
    }]
  });
  const partial = await service.search({ query: "test", categories: "general,news" });
  assert.equal(partial.ok, true);
  assert.equal(partial.payload.unresponsive_engines[0][2], "news blocked");

  const failed = await createChromiumSearchService({
    engines: [{ name: "bing", search: async () => { throw new Error("blocked"); } }]
  }).search({ query: "test" });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 502);
  assert.match(failed.error, /all search engines failed/);
});

test("chromium search service validates query and requested engines", async () => {
  const service = createChromiumSearchService({ engines: [{ name: "bing", search: async () => ({ results: [] }) }] });
  assert.equal((await service.search({ query: "" })).status, 400);
  assert.equal((await service.search({ query: "test", engines: "google" })).status, 503);
});

test("chromium search service only dispatches categories supported by each engine", async () => {
  const calls = [];
  const service = createChromiumSearchService({
    engines: [{
      name: "startpage",
      supportedCategories: ["general"],
      search: async ({ category }) => {
        calls.push(category);
        return { results: [{ url: "https://example.com", title: "Example" }] };
      }
    }]
  });
  const mixed = await service.search({ query: "test", categories: "general,news" });
  assert.equal(mixed.ok, true);
  assert.deepEqual(calls, ["general"]);
  const unsupported = await service.search({ query: "test", categories: "news" });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.status, 400);
  assert.match(unsupported.error, /supports the requested categories/);
});

test("chromium search service honors default engines and interleaves rankings", async () => {
  const engine = (name) => ({
    name,
    search: async () => ({
      results: [1, 2].map((rank) => ({ url: `https://${name}.test/${rank}`, title: `${name}-${rank}`, engines: [name] }))
    })
  });
  const service = createChromiumSearchService({
    engines: [engine("bing"), engine("brave")],
    defaultEngines: "bing,brave"
  });
  const result = await service.search({ query: "test", limit: 4 });
  assert.deepEqual(result.payload.results.map((item) => item.title), ["bing-1", "brave-1", "bing-2", "brave-2"]);
  assert.deepEqual(service.status(), {
    availableEngines: ["bing", "brave"],
    defaultEngines: ["bing", "brave"],
    ranking: { rankingMode: "interleave", engineWeights: {}, maxResultsPerHost: 0 },
    engines: {
      bing: { capabilities: null },
      brave: { capabilities: null }
    }
  });
  service.updateConfig({ defaultEngines: "brave" });
  assert.deepEqual((await service.search({ query: "test" })).payload.results.map((item) => item.title), ["brave-1", "brave-2"]);
});

test("chromium search service returns usable Bing results without waiting for slow Brave", async () => {
  let braveAborted = false;
  const service = createChromiumSearchService({
    engines: [{
      name: "bing",
      search: async () => ({
        results: [{ url: "https://example.test/bing", title: "Bing result", engines: ["bing"] }]
      })
    }, {
      name: "brave",
      search: async ({ signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          braveAborted = true;
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        }, { once: true });
      })
    }],
    defaultEngines: "bing,brave",
    partialResultGraceMs: 0
  });

  const result = await service.search({ query: "test" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(result.ok, true);
  assert.deepEqual(result.payload.results.map((item) => item.title), ["Bing result"]);
  assert.deepEqual(result.payload.unresponsive_engines, []);
  assert.deepEqual(result.payload.cancelled_engines, [[
    "brave",
    "general",
    "cancelled after another engine returned usable results"
  ]]);
  assert.equal(braveAborted, true);
});

test("chromium search service returns a gateway timeout when its request budget expires", async () => {
  let expire;
  const service = createChromiumSearchService({
    engines: [{ name: "bing", search: async ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    }) }],
    createBudget: ({ parentSignal }) => {
      const controller = new AbortController();
      expire = () => controller.abort();
      return { signal: controller.signal, get expired() { return controller.signal.aborted; }, dispose: () => {}, parentSignal };
    }
  });
  const pending = service.search({ query: "test" });
  expire();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.status, 504);
});

test("chromium search service records raw, retained and final engine metrics", async () => {
  const metrics = createSearchMetricsService({ engines: ["bing"] });
  const service = createChromiumSearchService({
    engines: [{
      name: "bing",
      search: async () => ({ results: [
        { url: "https://example.com/a", engine: "bing", engines: ["bing"] },
        { url: "https://example.com/a?utm_source=x", engine: "bing", engines: ["bing"] }
      ] })
    }],
    metrics
  });
  await service.search({ query: "test", limit: 1 });
  const stats = service.stats().engines.bing;
  assert.equal(stats.requests, 1);
  assert.equal(stats.rawResults, 2);
  assert.equal(stats.retainedResults, 1);
  assert.equal(stats.finalContributions, 1);
});

test("chromium search service applies structured enabled, default and weight settings", async () => {
  const engine = (name) => ({ name, search: async () => ({ results: [{ url: `https://${name}.test`, engine: name, engines: [name] }] }) });
  const service = createChromiumSearchService({
    engines: [engine("bing"), engine("brave")],
    defaultEngines: "bing,brave",
    rankingMode: "rrf"
  });
  service.updateConfig({ engineConfig: {
    bing: { enabled: false, defaultEnabled: false },
    brave: { enabled: true, defaultEnabled: true, weight: 2 }
  } });
  const result = await service.search({ query: "test" });
  assert.deepEqual(result.payload.results.map((item) => item.engine), ["brave"]);
  assert.equal(service.status().ranking.engineWeights.brave, 2);
});

test("chromium search service caches completed results and coalesces concurrent requests", async () => {
  let calls = 0;
  let finish;
  const service = createChromiumSearchService({
    engines: [{ name: "bing", search: async () => {
      calls += 1;
      return new Promise((resolve) => { finish = () => resolve({ results: [{ url: "https://example.test", engine: "bing" }] }); });
    } }],
    resultCache: createSearchResultCache(),
    inflightRegistry: createInflightSearchRegistry()
  });
  const first = service.search({ query: "same" });
  const second = service.search({ query: "same" });
  await Promise.resolve();
  finish();
  assert.equal((await first).ok, true);
  assert.equal((await second).ok, true);
  assert.equal((await service.search({ query: "same" })).ok, true);
  assert.equal(calls, 1);
  assert.equal(service.stats().cache.hits, 1);
  assert.equal(service.stats().inflight.coalescedRequests, 1);
});

test("chromium search service keeps request coalescing when result cache is disabled", async () => {
  let calls = 0;
  let finish;
  const service = createChromiumSearchService({
    engines: [{ name: "bing", search: async () => {
      calls += 1;
      return new Promise((resolve) => { finish = () => resolve({ results: [{ url: "https://example.test", engine: "bing" }] }); });
    } }],
    resultCache: null,
    inflightRegistry: createInflightSearchRegistry()
  });
  const first = service.search({ query: "same" });
  const second = service.search({ query: "same" });
  await Promise.resolve();
  finish();
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(service.stats().cache, null);
  assert.equal(service.stats().inflight.coalescedRequests, 1);
});

test("chromium search service does not cache failed or unhealthy empty responses", async () => {
  const cache = createSearchResultCache();
  assert.equal(shouldCacheResult({ ok: false }), false);
  assert.equal(shouldCacheResult({ ok: true, payload: { results: [], unresponsive_engines: [["bing", "general", "timeout"]] } }), false);
  assert.equal(shouldCacheResult({ ok: true, payload: { results: [{}], unresponsive_engines: [["bing", "general", "captcha"]] } }), false);
  assert.equal(cache.status().size, 0);
});

test("chromium search service runs a targeted controlled engine probe", async () => {
  const engine = {
    name: "bing",
    search: async () => ({ results: [] }),
    probe: async (input) => ({ results: [{ url: "https://example.test" }], input }),
    status: () => ({ health: { status: "healthy" } })
  };
  const service = createChromiumSearchService({ engines: [engine] });
  const result = await service.probeEngine("bing", { query: "Acme" });
  assert.equal(result.ok, true);
  assert.equal(result.resultCount, 1);
  assert.equal(result.status.health.status, "healthy");
  assert.equal((await service.probeEngine("unknown")).status, 404);
});
