"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { createCrawlerSearchProviderQueryService } = require("../crawler/crawler-search-provider-query-service.js");

function fixture() {
  const job = { id: "search", leaseId: "one", checkpoint: { radarScanStageArtifacts: {} } };
  const store = { saveRadarScanArtifact: async (_execution, { stage, revision, artifact }) => {
    job.checkpoint.radarScanStageArtifacts[`${stage}:${revision}`] = structuredClone(artifact);
    return { ok: true, artifact };
  } };
  return { job, store, open: (revision = "runtime") => createFinancingRadarScanCheckpointService({ store })
    .open(job, { searchRuntimeRevision: revision }) };
}

test("restart reuses successful search pages and fetches only the missing second page", async () => {
  const f = fixture();
  const calls = [];
  let failing = true;
  const provider = { label: "Search", supportsPaging: true, search: async (query, { pageNo }) => {
    calls.push([query, pageNo]);
    if (failing && pageNo === 2) throw new Error("temporary failure");
    return { pages: [{ url: `https://example.com/${pageNo}` }] };
  } };
  const service = createCrawlerSearchProviderQueryService({ searchResultLimit: 5,
    throwIfAborted: () => {}, isAbortError: () => false, reportCrawlProgress: () => {} });
  const run = session => service.fetchProvidersQueries([provider], [{ key: "funding", query: "funding" }],
    { searchCheckpoint: { run: session.runSearchUnit } });
  assert.equal((await run(f.open()))[0].value.failures.length, 1);
  f.job.leaseId = "two"; failing = false;
  const resumed = (await run(f.open()))[0].value;
  assert.equal(resumed.pages.length, 2);
  assert.deepEqual(resumed.failures, []);
  assert.deepEqual(calls, [["funding", 1], ["funding", 2], ["funding", 2]]);
  await run(f.open("changed"));
  assert.equal(calls.length, 5, "changed runtime invalidates raw search pages");
});

test("duplicate concurrent units execute once and unknown writes fence queued work until reload", async () => {
  const f = fixture(); let actions = 0;
  const action = async () => { actions++; return { pages: [] }; };
  const session = f.open();
  await Promise.all([session.runSearchUnit({ query: "one" }, action), session.runSearchUnit({ query: "one" }, action)]);
  assert.equal(actions, 1);
  const save = f.store.saveRadarScanArtifact;
  f.store.saveRadarScanArtifact = async (...args) => { await save(...args); throw new Error("response lost"); };
  const results = await Promise.allSettled([
    session.runSearchUnit({ query: "two" }, action), session.runSearchUnit({ query: "three" }, action)
  ]);
  assert.equal(results[0].status, "rejected");
  assert.match(results[1].reason.message, /待确认/);
  assert.equal(actions, 2);
  await f.open().runSearchUnit({ query: "two" }, action);
  assert.equal(actions, 2, "committed unit survives lost response");
});

test("search unit capacity rejects new work before an external request", async () => {
  const f = fixture();
  for (let i = 0; i < 128; i++) f.job.checkpoint.radarScanStageArtifacts[`search-unit:${i}`] = {};
  await assert.rejects(f.open().runSearchUnit({ query: "new" }, () => assert.fail("must not dispatch")),
    { code: "RADAR_SCAN_ARTIFACT_LIMIT" });
});

test("higher scan attempt repairs a partial search using saved pages and retains immutable history", async () => {
  const f = fixture();
  f.job.checkpoint.scanExecution = { attempts: 1 };
  let fail = true; const calls = [];
  const provider = { label: "Search", supportsPaging: true, search: async (_, { pageNo }) => {
    calls.push(pageNo);
    if (pageNo === 2 && fail) throw Object.assign(new Error("HTTP 503"), { statusCode: 503 });
    return { pages: [{ url: `https://example.com/${pageNo}` }] };
  } };
  const query = createCrawlerSearchProviderQueryService({ searchResultLimit: 5,
    throwIfAborted: () => {}, isAbortError: () => false, reportCrawlProgress: () => {} });
  const run = () => {
    const session = f.open();
    return session.runStage("search", { subject: "funding" }, async () => {
      const [result] = await query.fetchProvidersQueries([provider], [{ query: "funding" }], {
        searchCheckpoint: { run: session.runSearchUnit }
      });
      return { pages: result.value.pages, providerFailures: result.value.failures, queryResumeSupported: true };
    });
  };
  const partial = await run();
  assert.equal(partial.providerFailures.length, 1);
  await run();
  assert.deepEqual(calls, [1, 2], "same attempt cannot retry failed queries");
  f.job.leaseId = "next"; f.job.checkpoint.scanExecution.attempts = 2; fail = false;
  const recovered = await run();
  assert.equal(recovered.pages.length, 2);
  assert.deepEqual(recovered.providerFailures, []);
  assert.deepEqual(calls, [1, 2, 2]);
  const versions = Object.entries(f.job.checkpoint.radarScanStageArtifacts).filter(([key]) => key.startsWith("search:"));
  assert.equal(versions.length, 2);
  assert.deepEqual(versions.find(([, value]) => value.executionAttempt === 1)[1].data, partial);
  f.job.checkpoint.scanExecution.attempts = 3;
  await run();
  assert.deepEqual(calls, [1, 2, 2], "completed search does not regress");
  f.job.checkpoint.scanExecution.attempts = 1;
  await assert.rejects(run(), /执行次数无效/);
});

test("legacy partial search without query resume capability is not replayed", async () => {
  const f = fixture(); f.job.checkpoint.scanExecution = { attempts: 1 };
  const input = { subject: "funding" }; let calls = 0;
  const action = async () => { calls++; return { providerFailures: [{ code: "SEARCH_PROVIDER_FAILED" }] }; };
  await f.open().runStage("search", input, action);
  f.job.checkpoint.scanExecution.attempts = 2;
  await f.open().runStage("search", input, action);
  assert.equal(calls, 1);
});
