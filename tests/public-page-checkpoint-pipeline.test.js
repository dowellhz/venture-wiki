"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPublicPageCheckpointPipeline } = require("../crawler/public-page-checkpoint-pipeline.js");
const { createPublicPageFetcher } = require("../crawler/public-page-fetcher.js");
const { createCrawlerPageHydrationService } = require("../crawler/crawler-page-hydration-service.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");

function checkpoints() {
  const stages = {};
  const service = createFinancingRadarScanCheckpointService({ store: {
    saveRadarScanArtifact: async (_owner, { stage, revision, artifact }) => {
      stages[`${stage}:${revision}`] = structuredClone(artifact);
      return { ok: true, artifact };
    }
  } });
  return auditVersion => {
    const session = service.open({ id: "page-scan", leaseId: "lease", checkpoint: { radarScanStageArtifacts: stages } }, {});
    return { searchCheckpoint: { run: (input, action, options) => session.runSearchUnit({ ...input,
      runtimeRevision: input.operation === "public-page-acquisition-v1" ? "fetch-v1" : auditVersion
    }, action, options) } };
  };
}

test("audit interruption and model change reuse confirmed acquisition, with no HTML ledger duplication", async () => {
  const reopen = checkpoints();
  let fetches = 0;
  let audits = 0;
  const pipeline = createPublicPageCheckpointPipeline({
    pageContentQualityService: { assess: page => {
      assert.match(page.rawHtml, /original html/);
      return { verdict: "good" };
    } },
    pageContentAiAuditService: { auditPage: async page => {
      audits++;
      assert.equal(page.rawHtml, undefined);
      if (audits === 1) throw new Error("process interrupted during audit");
      return { available: true, valid: true };
    } }
  });
  const acquire = async () => { fetches++; return { url: "https://example.com", text: "complete source body", rawHtml: "original html" }; };
  const run = version => pipeline.acquireAndReview("https://example.com", "static", reopen(version), acquire);
  await assert.rejects(run("audit-v1"), /interrupted/);
  assert.equal((await run("audit-v1")).text, "complete source body");
  await run("audit-v1");
  assert.equal(audits, 2);
  await run("audit-v2");
  assert.equal(audits, 3);
  assert.equal(fetches, 1);
});

test("real hydration avoids nested checkpoint deadlock and bypasses a stale audited page cache", { timeout: 3000 }, async () => {
  const reopen = checkpoints();
  let fetches = 0;
  const body = "A complete company profile with products and financing evidence.";
  const fetcher = createPublicPageFetcher({
    minParsedTextLength: 5, cleanPublicPageText: text => text,
    appendAuditEvent: async () => {}, throwIfAborted: () => {}, isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    pageFetchTimeoutMs: 1000, pageFetchMaxAttempts: 1, pageFetchRetryDelayMs: 0,
    maxPageHtmlChars: 10000, reportCrawlProgress: () => {},
    publicHttpClient: { fetch: async () => { fetches++; return { ok: true, response: {
      ok: true, status: 200, text: async () => `<article>${body}</article>`
    } }; } },
    pageCacheService: { run: async () => assert.fail("audited page cache must not bypass stage versions") },
    pageContentAiAuditService: { auditPage: async () => ({ available: true, valid: true }) }
  });
  const hydration = createCrawlerPageHydrationService({ publicPageFetcher: fetcher,
    minParsedTextLength: 5, maxHydratedPages: 1, targetUsablePages: 1,
    throwIfAborted: () => {}, pageMatchesCompany: () => true
  });
  const run = () => hydration.hydrateCrawlerPages("Company", { pages: [{ url: "https://example.com" }] }, "search", "", reopen("audit-v1"));
  assert.match((await run()).pages[0].rawText, /complete company profile/);
  await run();
  assert.equal(fetches, 1);
});
