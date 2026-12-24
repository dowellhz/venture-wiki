"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const artifact = { version: 1, startedAt: "2026-09-28T00:00:00Z", candidates: [{ companyName: "示例公司", sourceText: "保留来源" }] };
test("scan checkpoints restore confirmed candidates across leases and invalidate changed inputs", async () => {
  const job = { id: "scan", leaseId: "first", checkpoint: {} };
  const service = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (execution, value) => {
    assert.equal(execution.leaseId, "first");
    job.checkpoint.radarScanArtifacts = { [value.revision]: structuredClone(value.artifact) };
    return { ok: true, artifact: value.artifact };
  } } });
  const first = service.open(job, { lookbackDays: 7 });
  assert.equal(first.restore(), null);
  await first.save(artifact);
  const restored = service.open({ ...job, leaseId: "replacement" }, { lookbackDays: 7 }).restore();
  assert.deepEqual(restored.candidates, artifact.candidates);
  assert.equal(restored.identity.taskId, "scan");
  assert.equal(restored.identity.promptVersion, "financing-discovery-v1");
  restored.candidates[0].companyName = "changed";
  assert.equal(first.restore().candidates[0].companyName, "示例公司");
  assert.equal(service.open(job, { lookbackDays: 14 }).restore(), null);
  assert.equal(service.open(job, { lookbackDays: 7, searchRuntimeRevision: "changed-runtime" }).restore(), null);
});
test("unknown checkpoint writes do not advance local state or allow overwrite without reload", async () => {
  let writes = 0;
  const service = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async () => {
    writes++; throw new Error("response lost");
  } } });
  const session = service.open({ id: "scan", leaseId: "lease" }, {});
  await assert.rejects(session.save(artifact), /response lost/);
  assert.equal(session.restore(), null);
  await assert.rejects(session.save(artifact), /待确认/);
  assert.equal(writes, 1);
});

test("aggregate confirmation must belong to the same execution attempt", async () => {
  const service = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_execution, value) => ({
    ok: true, artifact: { ...value.artifact, executionAttempt: 2 }
  }) } });
  const session = service.open({ id: "scan", leaseId: "lease", checkpoint: { scanExecution: { attempts: 1 } } }, {});
  await assert.rejects(session.save(artifact), /保存未确认/);
  assert.equal(session.restore(), null);
  await assert.rejects(session.save(artifact), /待确认/);
});

test("changing an extraction model invalidates extraction only, retaining search and RSS artifacts", async () => {
  const job = { id: "scan-stages", leaseId: "lease", checkpoint: { radarScanStageArtifacts: {} } };
  const service = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_execution, value) => {
    job.checkpoint.radarScanStageArtifacts[`${value.stage}:${value.revision}`] = structuredClone(value.artifact);
    return { ok: true, artifact: value.artifact };
  } } });
  const first = service.open(job, { extractionModel: "model-a" });
  for (const stage of ["search", "extraction", "rss"]) await first.runStage(stage, { input: stage }, async () => ({ source: stage }));
  const resumed = service.open({ ...job, leaseId: "next" }, { extractionModel: "model-b" });
  for (const stage of ["search", "rss"]) assert.deepEqual(await resumed.runStage(stage, { input: stage },
    () => assert.fail("compatible source work must not repeat")), { source: stage });
  assert.deepEqual(await resumed.runStage("extraction", { input: "extraction" }, async () => ({ changed: true })), { changed: true });
});

test("discovery resumes extraction without fetching completed search or RSS again", async () => {
  const { createFinancingCandidateDiscoveryService } = require("../radar-company/financing-candidate-discovery-service.js");
  const job = { id: "resume-discovery", leaseId: "first", checkpoint: { radarScanStageArtifacts: {} } };
  const checkpoints = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_execution, value) => {
    job.checkpoint.radarScanStageArtifacts[`${value.stage}:${value.revision}`] = structuredClone(value.artifact);
    return { ok: true, artifact: value.artifact };
  } } });
  let searches = 0; let rss = 0; let models = 0;
  let runtimeRevision = "runtime-a";
  const discovery = createFinancingCandidateDiscoveryService({ sourceDir: "/unused", appendAuditEvent: async () => {},
    getCrawlerRuntime: async () => ({ checkpointRevision: runtimeRevision, crawlerService: { fetchConfiguredSearchInfo: async () => {
      searches++; return { pages: [{ url: "https://source.example/one", title: "企业融资", rawText: "企业完成融资并提供软件服务。".repeat(80) }] };
    } } }),
    fetch: async url => {
      if (url === "https://rss.example/feed") { rss++; return { ok: true, text: async () => "<rss><channel></channel></rss>" }; }
      models++;
      if (models === 1) throw new Error("model unavailable");
      return { ok: true, json: async () => ({ content: [{ type: "text", text: "[]" }] }) };
    }
  });
  const config = { configuredSearchEnabled: true, itjuziRssEnabled: true, itjuziRssUrl: "https://rss.example/feed",
    lookbackDays: 7, extractionApiKey: "test", extractionModel: "model", extractionBaseUrl: "https://model.example/messages" };
  assert.equal((await discovery.discoverFinancingScan(config, { scanCheckpoint: checkpoints.open(job, config) })).ok, false);
  const recovered = await discovery.discoverFinancingScan(config, { scanCheckpoint: checkpoints.open({ ...job, leaseId: "second" }, config) });
  assert.equal(recovered.ok, true);
  assert.deepEqual({ searches, rss, models }, { searches: 1, rss: 1, models: 2 });
  runtimeRevision = "runtime-b";
  assert.equal((await discovery.discoverFinancingScan(config, { scanCheckpoint: checkpoints.open(job, config) })).ok, true);
  assert.deepEqual({ searches, rss, models }, { searches: 2, rss: 1, models: 2 });
});

test("a lost stage save response stops further work until reloading the committed artifact", async () => {
  const job = { id: "lost-stage-response", leaseId: "first", checkpoint: { radarScanStageArtifacts: {} } };
  let actions = 0;
  const checkpoints = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_execution, value) => {
    job.checkpoint.radarScanStageArtifacts[`${value.stage}:${value.revision}`] = structuredClone(value.artifact);
    throw new Error("response lost after commit");
  } } });
  const session = checkpoints.open(job, {});
  const run = () => { actions++; return [{ companyName: "保留公司" }]; };
  await assert.rejects(session.runStage("extraction", { source: "same" }, run), /response lost/);
  await assert.rejects(session.runStage("extraction", { source: "same" }, run), /待确认/);
  await assert.rejects(session.runStage("rss", {}, run), /待确认/);
  await assert.rejects(session.save(artifact), /待确认/);
  const recovered = checkpoints.open({ ...job, leaseId: "second" }, {});
  const value = await recovered.runStage("extraction", { source: "same" }, run);
  assert.deepEqual(value, [{ companyName: "保留公司" }]);
  value[0].companyName = "modified by caller";
  assert.deepEqual(await recovered.runStage("extraction", { source: "same" }, run), [{ companyName: "保留公司" }]);
  assert.equal(actions, 1);
});

test("a new execution resumes missing stages, appends aggregate history and preserves prior candidates", async () => {
  const { createFinancingRadarRunner } = require("../radar-company/financing-radar-runner.js");
  const job = { id: "partial", leaseId: "one", checkpoint: {
    scanExecution: { attempts: 1 }, radarScanArtifacts: {}, radarScanStageArtifacts: {}
  } };
  const checkpoints = createFinancingRadarScanCheckpointService({ store: { saveRadarScanArtifact: async (_execution, value) => {
    const history = value.stage ? job.checkpoint.radarScanStageArtifacts : job.checkpoint.radarScanArtifacts;
    const key = value.stage ? `${value.stage}:${value.revision}` : value.revision;
    if (history[key]) assert.deepEqual(value.artifact, history[key]);
    history[key] = structuredClone(value.artifact);
    return { ok: true, artifact: history[key] };
  } } });
  const calls = { search: 0, extraction: 0, rss: 0, discovery: 0 };
  let persisted;
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => {} },
    radarStateAccess: { readReconciledState: async () => ({ financingRadar: { candidates: [], runs: [] } }),
      writeRadarScan: async (_state, value) => { persisted = value; } },
    candidateDiscoveryService: { discoverFinancingScan: async (_config, context) => {
      calls.discovery++;
      await context.scanCheckpoint.runStage("search", {}, async () => { calls.search++; return { pages: [] }; });
      await context.scanCheckpoint.runStage("extraction", {}, async () => { calls.extraction++; return []; });
      try {
        const candidates = await context.scanCheckpoint.runStage("rss", {}, async () => {
          calls.rss++;
          if (calls.rss === 1) throw new Error("temporary RSS outage");
          return [{ companyName: "补回公司" }];
        });
        return { ok: true, candidates, outcome: "succeeded", failures: [] };
      } catch (error) {
        return { ok: false, candidates: [{ companyName: "先前产出" }], outcome: "partial",
          error: error.message, failures: [{ stage: "rss", code: "RSS_UNAVAILABLE" }] };
      }
    } }
  });
  const run = () => runner.runOnce("resume", { maxCandidates: 10 }, { job, scanCheckpoint: checkpoints.open(job, {}) });
  assert.equal((await run()).ok, false);
  const first = structuredClone(Object.values(job.checkpoint.radarScanArtifacts)[0]);
  assert.equal((await run()).ok, false);
  assert.equal(calls.discovery, 1, "same execution must not retry failed discovery");
  job.leaseId = "two"; job.checkpoint.scanExecution.attempts = 2;
  assert.equal((await run()).ok, true);
  assert.deepEqual(calls, { search: 1, extraction: 1, rss: 2, discovery: 2 });
  assert.deepEqual(persisted.candidates.map(value => value.companyName).sort(), ["先前产出", "补回公司"].sort());
  const history = Object.values(job.checkpoint.radarScanArtifacts);
  assert.equal(history.length, 2);
  assert.deepEqual(history.find(value => value.executionAttempt === 1), first);
  assert.equal(history.find(value => value.executionAttempt === 2).discovery.ok, true);
  job.leaseId = "three"; job.checkpoint.scanExecution.attempts = 3;
  assert.equal((await run()).ok, true);
  assert.equal(calls.discovery, 2, "completed discovery remains reusable after another lease replacement");
  await assert.rejects(checkpoints.open(job, {}).save(artifact), /不能覆盖/);
  job.checkpoint.scanExecution.attempts = 1;
  assert.throws(() => checkpoints.open(job, {}), /历史产物/);
});
