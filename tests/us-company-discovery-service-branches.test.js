"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSourceResult, createUsCompanyDiscoveryService } = require("../us-company/discovery-service.js");

const rss = `<rss><channel><item><title>Acme AI raises $12M seed round</title><link>https://example.test/acme</link><description>Acme AI funding</description><pubDate>2026-07-13</pubDate></item></channel></rss>`;

test("discovery source fetch validates fetch availability and HTTP failures", async () => {
  const unavailable = createUsCompanyDiscoveryService({ fetchImpl: null });
  await assert.rejects(() => unavailable.fetchSourceItems({ url: "https://example.test", type: "rss" }, { timeoutMs: 1000 }), /fetch is unavailable/);

  let request;
  const failed = createUsCompanyDiscoveryService({ fetchImpl: async (url, options) => {
    request = { url, options };
    return { ok: false, status: 503, statusText: "" };
  } });
  await assert.rejects(() => failed.fetchSourceItems({ url: "https://example.test", type: "rss" }, { timeoutMs: 1000 }), /503 fetch failed/);
  assert.match(request.options.headers.accept, /rss/);
  assert.match(request.options.headers["user-agent"], /enterprise-wiki/);
});

test("discovery source fetch parses RSS and WordPress responses", async () => {
  const requests = [];
  const service = createUsCompanyDiscoveryService({ fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      text: async () => url.includes("wordpress")
        ? JSON.stringify([{ title: { rendered: "Beta raises $8M" }, link: "https://example.test/beta" }])
        : rss
    };
  } });
  assert.equal((await service.fetchSourceItems({ url: "https://example.test/rss", type: "rss" }, { timeoutMs: 1000 })).length, 1);
  assert.equal((await service.fetchSourceItems({ url: "https://example.test/wordpress", type: "wordpress-json" }, { timeoutMs: 1000 })).length, 1);
  assert.match(requests[1].options.headers.accept, /json/);
});

test("discovery isolates source and search failures while retaining source metadata", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => { throw new Error("feed down"); },
    searchPort: { search: async () => { throw "search down"; } },
    now: () => "2026-07-14T00:00:00.000Z"
  });
  const result = await service.discover({
    sources: [{ id: "broken", type: "rss", url: "https://example.test/feed" }],
    discoverySearchEnabled: "1",
    lookbackDays: 0,
    maxCandidates: 0,
    searchTimeoutSeconds: 0
  });
  assert.equal(result.candidates.length, 0);
  assert.equal(result.sourceResults.length, 2);
  assert.equal(result.sourceResults[0].error, "feed down");
  assert.equal(result.sourceResults[1].error, "search down");
});

test("discovery supports disabled search and applies candidate limits", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({ ok: true, text: async () => rss }),
    now: () => "2026-07-14T00:00:00.000Z",
    id: (prefix) => `${prefix}-1`
  });
  const result = await service.discover({
    sources: [{ id: "rss", label: "", type: "rss", url: "https://example.test/feed", sourceStrength: "" }],
    discoverySearchEnabled: "0",
    lookbackDays: 7,
    maxCandidates: 1
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.sourceResults.length, 1);
  assert.equal(result.sourceResults[0].label, "rss");
});

test("search-only discovery sources skip direct fetch and rely on the search query path", async () => {
  let fetchCalls = 0;
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("must not fetch search-only source");
    },
    now: () => "2026-07-14T00:00:00.000Z"
  });
  const result = await service.discover({
    sources: [{ id: "finsmes-rss", type: "search-only", url: "https://www.finsmes.com" }],
    discoverySearchEnabled: "0"
  });

  assert.equal(fetchCalls, 0);
  assert.equal(result.sourceResults[0].ok, true);
  assert.match(result.sourceResults[0].skipped, /Bing/);
});

test("search discovery handles missing crawler and defensive result shapes", async () => {
  let service = createUsCompanyDiscoveryService({ searchPort: null });
  let result = await service.discoverFromSearch({}, { discoveredAt: "2026-07-14T00:00:00.000Z" });
  assert.equal(result.sourceResult.skipped, "crawler unavailable");

  let options;
  service = createUsCompanyDiscoveryService({ searchPort: { search: async (_name, _queries, nextOptions) => {
    options = nextOptions;
    return { pages: null, providers: null };
  } } });
  result = await service.discoverFromSearch({
    discoverySearchQueryLimit: 100,
    discoverySearchCandidatePageLimit: 1,
    discoverySearchHydratedPageLimit: 1,
    discoverySearchTargetUsablePages: 1,
    discoverySearchResultLimit: 1
  }, { discoveredAt: "2026-07-14T00:00:00.000Z", discoveryRunId: "run" });
  assert.equal(result.sourceResult.fetched, 0);
  assert.equal(options.queryLimit, 40);
  assert.equal(options.maxCandidatePages, 12);
  assert.equal(options.maxHydratedPages, 10);
  assert.equal(options.targetUsablePages, 8);
  assert.equal(options.searchResultLimit, 6);
});

test("discovery source result fills defaults and respects explicit tier", () => {
  assert.deepEqual(buildSourceResult(), { id: "", label: "", type: "", url: "", sourceStrength: "", sourceTier: "tier2" });
  assert.equal(buildSourceResult({ id: "s1", sourceStrength: "strong", sourceTier: "custom" }, { ok: true }).sourceTier, "custom");
  assert.equal(buildSourceResult({ id: "s1", sourceStrength: "strong" }).sourceTier, "tier1");
});
