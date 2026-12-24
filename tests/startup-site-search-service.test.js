"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStartupSiteSearchService } = require("../crawler/startup-site-search-service.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const site = { id: "source", name: "Source", hosts: ["example.com"], searchPathPatterns: [/^\/search/],
  resultPathPatterns: [/^\/article/], buildUrl: query => `https://example.com/search?q=${query}` };
const queries = [{ key: "first", query: "one" }, { key: "second", query: "two" }];
function service(fetchImpl) {
  return createStartupSiteSearchService({ fetchImpl, audit: { record: async () => {} },
    defaultSearchTimeoutMs: 1000, isAbortError: e => e.name === "AbortError", maxCandidatePages: 10,
    searchResultLimit: 5, signalWithTimeout: signal => ({ signal, clear() {} }),
    throwIfAborted: signal => signal?.throwIfAborted(), searchHintMatchesCompany: () => true,
    reportCrawlProgress: () => {}, formatSearchFailureReason: ({ statusCode }) => `HTTP ${statusCode}`,
    formatSearchStatusDetail: () => "", recordStartupSiteSearchStatus: () => {} });
}

test("startup site partial failure remains visible and restart requests only the missing query", async () => {
  const calls = []; let fail = true;
  const search = service(async url => {
    calls.push(url);
    if (url.endsWith("two") && fail) return { ok: false, status: 429 };
    return { ok: true, status: 200, text: async () => `<a href="/article/${url.endsWith("one") ? 1 : 2}">Funding</a>` };
  });
  const job = { id: "scan", leaseId: "first", checkpoint: { radarScanStageArtifacts: {} } };
  const checkpoints = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_, value) => {
    job.checkpoint.radarScanStageArtifacts[`${value.stage}:${value.revision}`] = structuredClone(value.artifact);
    return { ok: true, artifact: value.artifact };
  } } });
  const run = () => search.fetchStartupSiteSearchResult("company", queries, {
    searchCheckpoint: { run: checkpoints.open(job, { searchRuntimeRevision: "runtime" }).runSearchUnit }
  }, [site]);
  const partial = await run();
  assert.equal(partial.pages.length, 1);
  assert.equal(partial.failures.length, 1);
  assert.equal(partial.failures[0].statusCode, 429);
  assert.equal(partial.failures[0].query, "two");
  assert.equal(partial.failures[0].provider, "Source");
  fail = false; job.leaseId = "replacement";
  const resumed = await run();
  assert.equal(resumed.pages.length, 2);
  assert.deepEqual(resumed.failures, []);
  assert.deepEqual(calls, [site.buildUrl("one"), site.buildUrl("two"), site.buildUrl("two")]);
  assert.deepEqual(resumed.pages[0], partial.pages[0], "successful result retains its original timestamp and metadata");
});

test("startup site retains every failed query and propagates abort without wrapping it", async () => {
  const search = service(async () => ({ ok: false, status: 503 }));
  const result = await search.fetchStartupSiteSearchResult("company", queries, {}, [site]);
  assert.deepEqual(result.pages, []);
  assert.deepEqual(result.failures.map(f => f.query), ["one", "two"]);
  const aborted = service(async () => { throw Object.assign(new Error("cancelled"), { name: "AbortError" }); });
  await assert.rejects(aborted.fetchStartupSiteSearchResult("company", queries, {}, [site]), { name: "AbortError" });
});
