"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanySearchService } = require("../crawler/us-search-service.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { partitionSearchChannelFailures } = require("../crawler/search-provider-failover-policy.js");

function fixture(fetchImpl) {
  const stages = {};
  const checkpoints = createFinancingRadarScanCheckpointService({ store: {
    saveRadarScanArtifact: async (_owner, { stage, revision, artifact }) => {
      stages[`${stage}:${revision}`] = structuredClone(artifact);
      return { ok: true, artifact };
    }
  } });
  return {
    service: createUsCompanySearchService({ fetchImpl }),
    reopen() {
      const session = checkpoints.open({ id: "scan-1", leaseId: "lease-1",
        checkpoint: { radarScanStageArtifacts: structuredClone(stages) } }, { searchRuntimeRevision: "runtime-1" });
      return { maxSearchPages: 1, searchCheckpoint: { run: session.runSearchUnit } };
    }
  };
}

const config = { scope: "company_ingest_english", directBingBaseUrl: "https://www.bing.com" };
const response = (text) => ({ ok: true, text: async () => text });

test("Bing network failure retains its cause and query through channel classification", async () => {
  const { service, reopen } = fixture(async () => {
    throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
  });
  const result = await service.fetchConfiguredSearchResult("Adaptive AI",
    [{ key: "overview", query: "Adaptive AI company" }], reopen(), config);
  const issues = partitionSearchChannelFailures({ outcomes: [{ key: "configured", provider: "BingDirect",
    role: "primary", pages: [], failures: result.failures }] });
  assert.equal(issues.providerWarnings.length, 0);
  assert.equal(issues.providerFailures[0].causeCode, "ECONNRESET");
  assert.equal(issues.providerFailures[0].operation, "web");
  assert.equal(issues.providerFailures[0].queryKey, "overview");
  assert.equal(issues.providerFailures[0].baseUrl, "https://www.bing.com");
});

test("Bing checkpoints page one independently from a failed second page", { timeout: 3000 }, async () => {
  const calls = [];
  let failed = false;
  const { service, reopen } = fixture(async (url) => {
    calls.push(url);
    const second = new URL(url).searchParams.get("first") !== "1";
    if (second && !failed) { failed = true; return { ok: false, status: 503 }; }
    return response(`<li class="b_algo"><h2><a href="https://adaptive.ai/${second ? "about" : ""}">Adaptive AI</a></h2></li>`);
  });
  const queries = [{ key: "overview", query: "Adaptive AI company" }];
  const context = () => ({ ...reopen(), maxSearchPages: 2 });
  const first = await service.fetchConfiguredSearchResult("Adaptive AI", queries, context(), config);
  assert.equal(first.pages.length, 1);
  assert.equal(first.failures[0].code, "SEARCH_PROVIDER_PAGE_FAILED");
  assert.equal(first.failures[0].pageNo, 2);
  assert.equal(first.failures[0].statusCode, 503);
  const result = await service.fetchConfiguredSearchResult("Adaptive AI", queries, context(), config);
  assert.equal(result.pages.length, 2);
  assert.deepEqual(result.failures, []);
  assert.equal(calls.filter(url => new URL(url).searchParams.get("first") === "1").length, 1);
  assert.equal(calls.length, 3);
});

test("Bing resumes RSS after failure without fetching completed HTML again", { timeout: 3000 }, async () => {
  const calls = [];
  let failed = false;
  const { service, reopen } = fixture(async (url) => {
    calls.push(url);
    if (!url.includes("format=rss")) return response("<html>Verify you are human</html>");
    if (!failed) { failed = true; return { ok: false, status: 503 }; }
    return response('<rss><channel><item><title>Adaptive AI</title><link>https://adaptive.ai/</link></item></channel></rss>');
  });
  const queries = [{ key: "overview", query: "Adaptive AI company" }];
  const first = await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.equal(first.failures.length, 1);
  assert.equal(first.failures[0].operation, "rss");
  assert.equal(first.failures[0].statusCode, 503);
  const second = await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.equal(second.pages[0].url, "https://adaptive.ai/");
  assert.equal(calls.filter(url => !url.includes("format=rss")).length, 1);
  assert.equal(calls.filter(url => url.includes("format=rss")).length, 2);
  await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.equal(calls.length, 3);
});

test("Bing retries failed news but reuses successful query pages across checkpoint reopen", { timeout: 3000 }, async () => {
  const calls = [];
  let newsFailed = false;
  const { service, reopen } = fixture(async (url) => {
    calls.push(url);
    if (url.includes("/news/")) {
      if (!newsFailed) { newsFailed = true; return { ok: false, status: 503 }; }
      return response('<a href="https://example.com/adaptive-funding">Adaptive AI funding</a>');
    }
    return response('<li class="b_algo"><h2><a href="https://adaptive.ai/">Adaptive AI</a></h2><p>Adaptive AI company</p></li>');
  });
  const queries = [{ key: "funding", query: "Adaptive AI funding" }];
  const first = await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.equal(first.pages.length, 1);
  assert.equal(first.failures[0].operation, "news");
  assert.equal(first.failures[0].statusCode, 503);
  const second = await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.deepEqual(second.failures, []);
  assert.equal(calls.filter(url => url.includes("/news/")).length, 2);
  assert.equal(calls.filter(url => !url.includes("/news/")).length, 1);
  await service.fetchConfiguredSearchResult("Adaptive AI", queries, reopen(), config);
  assert.equal(calls.length, 3);
});
