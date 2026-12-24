"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerSearchOrchestratorService } = require("../crawler/crawler-search-orchestrator-service.js");
const { createSearchProviderFailoverPolicy } = require("../crawler/search-provider-failover-policy.js");
const { createBingDirectProvider } = require("../crawler/providers/bing-direct-provider.js");
const { normalizeConfiguredSearchProvider } = require("../crawler/providers/search-provider-registry.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { decideScanRetry } = require("../radar-company/financing-radar-scan-retry-policy.js");

function orchestrator(provider) {
  return createCrawlerSearchOrchestratorService({
    configuredSearchAdapter: normalizeConfiguredSearchProvider(provider),
    audit: { record: async () => {} },
    getCrawlerConfig: () => ({ scope: "us_company_radar", startupSiteEnabled: "0",
      directBingBaseUrl: "https://www.bing.com" }),
    getWebSearchConfig: () => ({ enabled: "0" }), webSearchApiKey: () => "",
    searchProviderFailoverPolicy: createSearchProviderFailoverPolicy(),
    throwIfAborted: () => {}, isAbortError: () => false,
    maxSearchQueries: 3, maxHydratedPages: 4, targetUsablePages: 1, minParsedTextLength: 5,
    candidateSelectionService: { select: pages => ({ pages }), observe: async () => {} },
    pageHydrationService: { hydrateCrawlerPages: async (_subject, { pages }) => ({
      pages: pages.map(page => ({ ...page, rawText: "Adaptive AI company funding evidence" }))
    }) }
  });
}

const queries = [{ key: "funding", query: "Adaptive AI funding" }];
const at = "2026-09-29T00:00:00Z";
const job = { id: "scan-1", leaseId: "lease-1", checkpoint: {
  scanExecution: { version: 1, attempts: 1, startedAt: at }
} };
function retry(result) {
  return decideScanRetry(job, at, { code: "RADAR_SCAN_PARTIAL", result: {
    failures: result.providerFailures.map(failure => ({ ...failure, stage: "search", resumable: result.queryResumeSupported }))
  } });
}

test("real Bing capability reaches channel classification and bounded retry; successful units survive reopen", async () => {
  let webCalls = 0;
  let newsCalls = 0;
  const provider = createBingDirectProvider({ serviceOptions: { fetchImpl: async url => {
    if (url.includes("/news/")) {
      newsCalls += 1;
      return newsCalls === 1 ? { ok: false, status: 503 } : { ok: true, text: async () => "<html></html>" };
    }
    webCalls += 1;
    return { ok: true, text: async () => '<li class="b_algo"><h2><a href="https://adaptive.ai/">Adaptive AI</a></h2></li>' };
  } } });
  const stages = {};
  const checkpoints = createFinancingRadarScanCheckpointService({ store: {
    saveRadarScanArtifact: async (_owner, { stage, revision, artifact }) => {
      stages[`${stage}:${revision}`] = structuredClone(artifact);
      return { ok: true, artifact };
    }
  } });
  function context() {
    const session = checkpoints.open({ ...job, checkpoint: { ...job.checkpoint, radarScanStageArtifacts: stages } }, {});
    return { maxSearchPages: 1, includeDomainHypotheses: false, searchCheckpoint: { run: session.runSearchUnit } };
  }
  const service = orchestrator(provider);
  const first = await service.fetchConfiguredSearchInfo("Adaptive AI", queries, context());
  assert.equal(first.queryResumeSupported, true);
  assert.equal(first.providerFailures[0].operation, "news");
  assert.equal(first.pages.length, 1);
  assert.equal(retry(first).allowed, true);
  const second = await service.fetchConfiguredSearchInfo("Adaptive AI", queries, context());
  assert.deepEqual(second.providerFailures, []);
  assert.equal(webCalls, 1);
  assert.equal(newsCalls, 2);
});

test("unknown custom adapters and replacement Bing services do not inherit recovery capability", async () => {
  for (const capability of [undefined, false, "true"]) {
    const custom = { supportsQueryCheckpoint: capability, shouldUseConfiguredSearch: () => true,
      fetchConfiguredSearchResult: async () => ({ pages: [], failures: [{ message: "HTTP 503", statusCode: 503 }] }) };
    const result = await orchestrator(custom).fetchConfiguredSearchInfo("Adaptive AI", queries, {
      searchCheckpoint: { run: (_input, action) => action() }
    });
    assert.equal(result.queryResumeSupported, false);
    assert.equal(retry(result).allowed, false);
    assert.equal(createBingDirectProvider({ searchService: custom }).supportsQueryCheckpoint, false);
  }
});

test("Bing capability without a checkpoint does not authorize automatic replay", async () => {
  const provider = createBingDirectProvider({ serviceOptions: { fetchImpl: async () => ({ ok: false, status: 503 }) } });
  const result = await orchestrator(provider).fetchConfiguredSearchInfo("Adaptive AI", queries);
  assert.equal(result.queryResumeSupported, false);
  assert.equal(retry(result).allowed, false);
});

test("all Bing origins failing does not append a misleading empty-result blocker", async () => {
  const provider = createBingDirectProvider({ serviceOptions: { fetchImpl: async () => ({ ok: false, status: 503 }) } });
  const result = await provider.fetchConfiguredSearchResult("Adaptive AI", queries, {}, {
    scope: "us_company_radar", directBingBaseUrls: ["https://www.bing.com", "https://cn.bing.com"]
  });
  assert.equal(result.failures.length, 2);
  assert.ok(result.failures.every(item => item.code === "SEARCH_PROVIDER_PAGE_FAILED" && item.statusCode === 503));
});
