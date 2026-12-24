"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCrawlerPageHydrationService
} = require("../crawler/crawler-page-hydration-service.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { partitionPageAcquisitionFailures } = require("../crawler/search-provider-failover-policy.js");

test("rejected page bodies are not accepted or checkpointed and acquisition failures retain HTTP status", async () => {
  for (const rejected of [{ error: "HTTP 503", statusCode: 503 }, { aiAudit: { valid: false } }, { quality: { verdict: "bad" } }]) {
    const checkpoint = createFinancingRadarScanCheckpointService({ store: {
      saveRadarScanArtifact: () => assert.fail("rejected body must not become a completed checkpoint")
    } }).open({ id: "scan", leaseId: "lease" }, {});
    const service = createCrawlerPageHydrationService({ minParsedTextLength: 20,
      throwIfAborted: () => {}, pageMatchesCompany: () => true, searchHintMatchesCompany: () => true,
      publicPageFetcher: { fetchPublicPage: async () => ({ text: "A long but rejected source body.", ...rejected }) }
    });
    const result = await service.hydrateCrawlerPage("Company", { url: "https://example.com/article" }, "search", "", {
      searchCheckpoint: { run: checkpoint.runSearchUnit }
    });
    assert.equal(result.rawText, "");
    assert.equal(result.fetchStatus, "failed");
    const blocked = partitionPageAcquisitionFailures([result], []);
    assert.equal(blocked.providerFailures[0].code, "SEARCH_PAGE_ACQUISITION_FAILED");
    assert.equal(blocked.providerFailures[0].statusCode, rejected.statusCode || 0);
    const optional = partitionPageAcquisitionFailures([result], [{ rawText: "usable other source" }]);
    assert.deepEqual(optional.providerFailures, []);
    assert.deepEqual(optional.providerWarnings, blocked.providerFailures);
  }
});

test("durable hydration reuses acquired content across leases but retries empty acquisitions", async () => {
  const job = { id: "scan", leaseId: "first", checkpoint: { radarScanStageArtifacts: {} } };
  const checkpoints = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_, value) => {
    job.checkpoint.radarScanStageArtifacts[`${value.stage}:${value.revision}`] = structuredClone(value.artifact);
    return { ok: true, artifact: value.artifact };
  } } });
  const calls = [];
  let available = false;
  const service = createCrawlerPageHydrationService({ minParsedTextLength: 20,
    throwIfAborted: () => {}, pageMatchesCompany: () => true, searchHintMatchesCompany: () => true,
    publicPageFetcher: { fetchPublicPage: async url => {
      calls.push(url);
      return url.endsWith("two") && !available ? { text: "", error: "HTTP 503" }
        : { text: "Preserved substantive source material.", title: "Source", aiAudit: { available: true, valid: true } };
    } }
  });
  const context = (revision = "runtime") => ({ searchCheckpoint: {
    run: checkpoints.open(job, { searchRuntimeRevision: revision }).runSearchUnit
  } });
  const first = await service.hydrateCrawlerPage("Company", { url: "https://example.com/one" }, "search", "", context());
  const failed = await service.hydrateCrawlerPage("Company", { url: "https://example.com/two" }, "search", "", context());
  assert.equal(failed.fetchStatus, "failed");
  assert.equal(Object.keys(job.checkpoint.radarScanStageArtifacts).length, 1);
  available = true; job.leaseId = "replacement";
  const reused = await service.hydrateCrawlerPage("Company", { url: "https://example.com/one" }, "search", "", context());
  assert.deepEqual(reused, first, "confirmed source timestamp is stable across recovery");
  const second = await service.hydrateCrawlerPage("Company", { url: "https://example.com/two" }, "search", "", context());
  assert.equal(second.fetchStatus, "fetched");
  assert.deepEqual(calls, ["https://example.com/one", "https://example.com/two", "https://example.com/two"]);
  await service.hydrateCrawlerPage("Company", { url: "https://example.com/one" }, "search", "", context("changed"));
  assert.equal(calls.length, 4);
});

test("failed hydration checkpoint confirmation prevents reporting an unconfirmed result", async () => {
  const checkpoint = createFinancingRadarScanCheckpointService({ store: {
    saveRadarScanArtifact: async () => { throw new Error("save response lost"); }
  } }).open({ id: "scan", leaseId: "lease" }, {});
  let fetched = 0;
  const service = createCrawlerPageHydrationService({ minParsedTextLength: 20,
    throwIfAborted: () => {}, pageMatchesCompany: () => true,
    publicPageFetcher: { fetchPublicPage: async () => { fetched++; return { text: "Substantive acquired source body." }; } }
  });
  const run = () => service.hydrateCrawlerPage("Company", { url: "https://example.com/one" }, "search", "", {
    searchCheckpoint: { run: checkpoint.runSearchUnit }
  });
  await assert.rejects(run(), /response lost/);
  await assert.rejects(run(), /待确认/);
  assert.equal(fetched, 1);
});

test("crawler hydration preserves a discovered URL and marks blocked acquisition", async () => {
  const frontier = [];
  const service = createCrawlerPageHydrationService({
    maxHydratedPages: 4,
    minParsedTextLength: 20,
    targetUsablePages: 2,
    publicPageFetcher: {
      fetchPublicPage: async () => ({
        text: "",
        error: "HTTP 403",
        errorCode: "PLAYWRIGHT_RENDER_FAILED",
        infrastructureFailure: true,
        fetchBlocked: true
      })
    },
    throwIfAborted: () => {},
    pageMatchesCompany: () => true,
    searchHintMatchesCompany: () => true,
    isUsableSourcePage: () => false,
    hasSearchHint: () => true,
    frontierCandidateService: {
      recordSearchCandidates: async (payload) => frontier.push(payload)
    }
  });

  const result = await service.hydrateCrawlerPages("Acme", {
    pages: [{
      url: "https://investing.com/acme",
      title: "Acme raises funding",
      searchSummary: "Acme raised a financing round."
    }]
  });

  assert.deepEqual(result.urls, ["https://investing.com/acme"]);
  assert.equal(result.pages[0].sourceAcquisitionStatus, "fetch_blocked");
  assert.equal(result.pages[0].fetchStatus, "failed");
  assert.equal(result.pages[0].fetchError, "HTTP 403");
  assert.equal(result.pages[0].infrastructureFailure, true);
  assert.equal(frontier.length, 1);
  assert.equal(frontier[0].pages[0].url, "https://investing.com/acme");
});
