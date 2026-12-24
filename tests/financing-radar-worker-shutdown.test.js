"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingAutoIngestRunner } = require("../radar-company/financing-auto-ingest-runner.js");
const { createFinancingRadarRunner } = require("../radar-company/financing-radar-runner.js");
for (const kind of ["manual", "auto", "manual-job"]) test(`shutdown waits for in-flight ${kind} work and refuses new passes`, async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let entered, release, exited = 0, deadline, calls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const work = async () => { calls++; entered(); await new Promise(resolve => { release = resolve; }); return true; };
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => ({}), refreshProcessEnv: () => {}, workerConfigReader: { read: () => ({ enabled: true }) },
    radarRunner: { isRunning: () => false, runOnce: work }, financingAutoIngestRunner: { autoIngestFinancingCandidates: work },
    consumeManualScanJob: kind === "manual-job" ? work : null, stopManualEvidence: async () => {},
    setTimeoutFn: fn => { deadline = fn; return 1; }, clearTimeoutFn: () => {}, log: () => {}, processExit: () => { exited++; }
  });
  const pending = kind === "manual" ? scheduler.runManualOnce() : kind === "auto"
    ? scheduler.autoIngestPendingIfIdle({ autoIngestEnabled: true }) : scheduler.runIfDue("interval");
  await started;
  const stopping = scheduler.stop(); await Promise.resolve();
  assert.equal(exited, 0); assert.equal(typeof deadline, "function");
  await scheduler.runManualOnce(); await scheduler.runIfDue("interval");
  release(); await pending; await stopping;
  assert.equal(exited, 1); assert.equal(calls, 1);
});
test("automatic ingestion releases a late-acquired lock without starting a stage after stop", async () => {
  let stopping = false, released = 0;
  const runner = createFinancingAutoIngestRunner({ isStopping: () => stopping,
    autoIngestLease: { acquire: async () => { stopping = true; return async () => { released++; }; } },
    readReconciledState: async () => assert.fail("no stage after stop") });
  assert.equal((await runner.autoIngestFinancingCandidates({})).reason, "stopping");
  assert.equal(released, 1);
  assert.equal((await runner.autoIngestFinancingCandidates({})).reason, "stopping");
  assert.equal(released, 1);
});
test("automatic ingestion finishes its current stage but does not start recovery after stop", async () => {
  let stopping = false;
  const runner = createFinancingAutoIngestRunner({ isStopping: () => stopping,
    postgresWikiStore: {
      readFinancingRadarDrafts: async () => { stopping = true; return []; },
      archiveDraftRecord: async () => assert.fail("no drafts")
    },
    readReconciledState: async () => assert.fail("no following stage") });
  assert.equal((await runner.autoIngestFinancingCandidates({})).reason, "stopping");
});
test("scan preserves discovered results but skips follow-on ingestion when stopping", async () => {
  let stopping = false, saved = 0, released = 0;
  const runner = createFinancingRadarRunner({ isStopping: () => stopping,
    runLock: { acquire: async () => async () => { released++; } },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => {}, autoIngestFinancingCandidates: async () => assert.fail("no follow-on work") },
    candidateDiscoveryService: { discoverFinancingScan: async () => { stopping = true; return { ok: true, candidates: [], outcome: "succeeded" }; } },
    radarStateAccess: { readReconciledState: async () => ({ entries: [], financingRadar: { candidates: [] } }), writeRadarScan: async () => { saved++; } }
  });
  assert.equal((await runner.runOnce("test", { autoIngestEnabled: true })).ok, true);
  assert.equal(saved, 1); assert.equal(released, 1);
});
test("scan releases a lock acquired after shutdown without cleanup or discovery", async () => {
  let stopping = false, released = 0;
  const runner = createFinancingRadarRunner({ isStopping: () => stopping,
    runLock: { acquire: async () => { stopping = true; return async () => { released++; }; } },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => assert.fail("no new stage") }
  });
  await assert.rejects(runner.runOnce("test", {}), { code: "RADAR_WORKER_STOPPING" });
  assert.equal(released, 1); assert.equal(runner.isRunning(), false);
});
test("shutdown deadline bounds a non-cooperative scan even without an evidence consumer", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let entered, release, expire, exited = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => ({}), refreshProcessEnv: () => {}, workerConfigReader: { read: () => ({}) },
    radarRunner: { runOnce: async () => { entered(); await new Promise(resolve => { release = resolve; }); } },
    setTimeoutFn: (fn, ms) => { assert.equal(ms, 10000); expire = fn; return 1; }, clearTimeoutFn: () => {},
    log: () => {}, processExit: () => { exited++; }
  });
  const running = scheduler.runManualOnce(); await started;
  const stopping = scheduler.stop(); assert.equal(exited, 0);
  expire(); await stopping; assert.equal(exited, 1);
  release(); await running; assert.equal(exited, 1);
});

test("worker failure reports candidate and stage context", async () => {
  const logs = [], audits = [];
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  const scheduler = createFinancingRadarWorkerScheduler({
    log: (message) => logs.push(message),
    stateStore: { appendAuditEvent: async (type, detail) => audits.push({ type, detail }) }
  });
  const error = Object.assign(new Error("write conflict"), {
    code: "RADAR_CANDIDATE_WRITE_CONFLICT",
    candidateId: "candidate-1",
    stage: "identity-repair"
  });

  scheduler.reportFailure(error);
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(logs[0], /code=RADAR_CANDIDATE_WRITE_CONFLICT candidate=candidate-1 stage=identity-repair/);
  assert.deepEqual(audits[0], {
    type: "financing.radar.failure",
    detail: {
      actor: "融资雷达后台",
      reason: "write conflict",
      code: "RADAR_CANDIDATE_WRITE_CONFLICT",
      candidateId: "candidate-1",
      stage: "identity-repair"
    }
  });
});
