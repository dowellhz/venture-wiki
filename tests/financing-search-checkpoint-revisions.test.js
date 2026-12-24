"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSearchUnitRevisions, searchUnitRuntimeRevision } = require("../radar-company/financing-search-checkpoint-revisions.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { createFinancingCandidateDiscoveryService } = require("../radar-company/financing-candidate-discovery-service.js");

function snapshot() {
  return { crawler: { chromiumSearchBaseUrl: "https://search.example", searchLanguage: "zh-CN" },
    webSearch: { model: "search-a", baseUrl: "https://model.example", apiKey: "secret" },
    model: { model: "audit-a", apiKey: "secret" }, crawlerRuntime: { searchLimits: {} },
    limits: { searchResultLimit: 8, pageFetchTimeoutMs: 12000 }, page: { minParsedTextLength: 20 } };
}

test("audit and channel configuration changes invalidate only dependent search units", () => {
  const original = snapshot();
  const base = buildSearchUnitRevisions(original);
  for (const [change, expected] of [
    [s => { s.model.model = "audit-b"; }, ["hydration"]],
    [s => { s.crawler.chromiumSearchBaseUrl = "https://other.example"; }, ["Chromium Search"]],
    [s => { s.webSearch.model = "search-b"; }, ["DeepSeek WebSearch"]],
    [s => { s.limits.maxHydratedPages = 50; }, []],
    [s => { s.model.apiKey = "rotated"; s.webSearch.apiKey = "rotated"; }, []],
    [s => { s.limits.searchResultLimit = 10; }, ["Chromium Search", "Bocha", "StartupSites"]]
  ]) {
    const next = structuredClone(original); change(next);
    const current = buildSearchUnitRevisions(next);
    assert.deepEqual(Object.keys(base).filter(key => base[key] !== current[key]), expected);
  }
  assert.equal(searchUnitRuntimeRevision({ checkpointRevision: "fallback", searchUnitRevisions: base }, { provider: "unknown" }), "fallback");
});

test("a changed aggregate config reuses persisted queries while rerunning affected hydration", async () => {
  const stages = {};
  const store = { saveRadarScanArtifact: async (_owner, { stage, revision, artifact }) => {
    stages[`${stage}:${revision}`] = structuredClone(artifact);
    return { ok: true, artifact };
  } };
  const service = createFinancingRadarScanCheckpointService({ store });
  let queries = 0;
  let pages = 0;
  const config = snapshot();
  async function run(aggregate) {
    const runtime = { checkpointRevision: aggregate, searchUnitRevisions: buildSearchUnitRevisions(config) };
    const session = service.open({ id: "scan", leaseId: "lease", checkpoint: { radarScanStageArtifacts: stages } }, { searchRuntimeRevision: aggregate });
    const query = { provider: "Chromium Search", query: "funding", pageNo: 1 };
    const page = { operation: "hydrate-public-page-v1", url: "https://example.com" };
    await session.runSearchUnit({ ...query, runtimeRevision: searchUnitRuntimeRevision(runtime, query) }, async () => { queries++; return { pages: [] }; });
    await session.runSearchUnit({ ...page, runtimeRevision: searchUnitRuntimeRevision(runtime, page) }, async () => { pages++; return { text: "saved body" }; });
  }
  await run("all-a");
  config.model.model = "audit-b";
  await run("all-b");
  assert.equal(queries, 1);
  assert.equal(pages, 2);
});

test("discovery passes the unit revision instead of the aggregate revision to storage", async () => {
  const revisions = [];
  const runtime = { checkpointRevision: "aggregate", searchUnitRevisions: { "Chromium Search": "query-config" },
    crawlerService: { fetchConfiguredSearchInfo: async (_subject, _queries, context) => {
      await context.searchCheckpoint.run({ provider: "Chromium Search" }, async () => ({ pages: [] }));
      return { pages: [] };
    } }
  };
  const discovery = createFinancingCandidateDiscoveryService({ sourceDir: "/unused", appendAuditEvent: async () => {} });
  await discovery.discoverFinancingScan({ configuredSearchEnabled: true }, { scanCrawlerRuntime: runtime,
    scanCheckpoint: { runSearchUnit: async (input, action) => { revisions.push(input.runtimeRevision); return action(); } }
  });
  assert.deepEqual(revisions, ["query-config"]);
});
