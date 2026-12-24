"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceRecoveryService } = require("../radar-company/manual-evidence-recovery-service.js");
const record = { candidateId: "c", checkpoint: { manualEvidenceProgress: { urls: ["https://stale.test/"], fetchBudget: {} } } };
test("consumer uses claimed request URLs instead of listing snapshot", async () => {
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async () => [record] },
    workService: { run: async (id, execute, execution) => {
      assert.equal(id, "c"); assert.equal(execution.resumeManualEvidence, true);
      return execute({ id }, { manualEvidenceRecoveryUrls: ["https://current.test/"] });
    } }, supplement: async (_candidate, input) => { assert.deepEqual(input.urls, ["https://current.test/"]); return { ok: true }; } });
  assert.equal((await service.consumePending()).consumed, true);
});
test("consumer prevents overlapping local passes and contains store failure", async () => {
  let release;
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: () => new Promise(resolve => { release = resolve; }) } });
  const pending = service.consumePending();
  assert.equal((await service.consumePending()).consumed, false);
  release([]); assert.equal((await pending).consumed, false);
  const failed = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async () => { throw new Error("offline"); } } });
  assert.equal((await failed.consumePending()).error, "offline");
});
test("worker interval invokes recovery before regular ingestion even when scan is not due", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  const calls = [];
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => new Map(), refreshProcessEnv: () => {},
    workerConfigReader: { read: () => ({ enabled: true, autoIngestEnabled: true, runAt: "12:00" }) },
    consumeManualEvidence: async () => { calls.push("recovery"); return { ok: true, consumed: true }; },
    financingAutoIngestRunner: { autoIngestFinancingCandidates: async () => { calls.push("ingest"); } },
    radarRunner: { isRunning: () => false }, currentDateKey: () => "today", isRunAtDue: () => false
  });
  await scheduler.runIfDue("interval");
  assert.deepEqual(calls, ["recovery", "ingest"]);
});
test("worker throttles expensive maintenance independently from the lightweight scheduler poll", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  const calls = [];
  let clock = 1000;
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => new Map(), refreshProcessEnv: () => {},
    workerConfigReader: { read: () => ({ enabled: true, autoIngestEnabled: true, runAt: "12:00" }) },
    consumeManualEvidence: async () => { calls.push("recovery"); return { ok: true, consumed: false }; },
    financingAutoIngestRunner: { autoIngestFinancingCandidates: async () => { calls.push("ingest"); } },
    radarRunner: { isRunning: () => false }, currentDateKey: () => "today", isRunAtDue: () => false,
    nowMs: () => clock, defaultMaintenancePollMs: 10 * 60 * 1000
  });

  await scheduler.runIfDue("interval");
  clock += 60 * 1000;
  await scheduler.runIfDue("interval");
  assert.deepEqual(calls, ["recovery", "ingest"]);
  clock += 9 * 60 * 1000;
  await scheduler.runIfDue("interval");
  assert.deepEqual(calls, ["recovery", "ingest", "recovery", "ingest"]);
});
test("worker coalesces overlapping scheduled polls", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let releaseRead;
  let reads = 0;
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => {
      reads += 1;
      await new Promise(resolve => { releaseRead = resolve; });
      return new Map();
    },
    refreshProcessEnv: () => {},
    workerConfigReader: { read: () => ({ enabled: false }) },
    radarRunner: { isRunning: () => false }
  });

  const first = scheduler.runIfDue("interval");
  await new Promise(resolve => setImmediate(resolve));
  const second = scheduler.runIfDue("interval");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  releaseRead();
  await Promise.all([first, second]);
});
test("worker initializes the persisted scan baseline only once per process", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let baselineReads = 0;
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => new Map(), refreshProcessEnv: () => {},
    workerConfigReader: { read: () => ({ enabled: true, autoIngestEnabled: false, intervalMs: 60 * 60 * 1000 }) },
    financingAutoIngestRunner: { autoIngestFinancingCandidates: async () => assert.fail("disabled") },
    radarRunner: { isRunning: () => false, runOnce: async () => assert.fail("not due") },
    readPersistedLatestRunMs: async () => { baselineReads += 1; return Date.now(); }
  });

  await scheduler.runIfDue("interval");
  await scheduler.runIfDue("interval");
  assert.equal(baselineReads, 1);
});
test("consumer dispatches the claimed reevaluation without fetching stale URLs", async () => {
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async () => [record] },
    workService: { run: async (_id, run) => run({ id: "c" }, { manualEvidenceRecoveryMode: "reevaluate" }) },
    supplement: async () => assert.fail("must not fetch"), reevaluate: async candidate => { assert.equal(candidate.id, "c"); return { ok: true }; }
  });
  assert.equal((await service.consumePending()).result.ok, true);
});
test("invalid first-page requests cannot starve a valid candidate on a later page", async () => {
  const cursors = [];
  const service = createManualEvidenceRecoveryService({
    store: { listManualEvidenceRecoveryCandidates: async ({ afterCandidateKey }) => {
      cursors.push(afterCandidateKey);
      return afterCandidateKey ? [{ ...record, candidateKey: "valid" }] : Array.from({ length: 100 }, (_, i) => ({ candidateKey: `bad-${i}`, checkpoint: {} }));
    } }, workService: { run: async () => ({ ok: true }) }
  });
  assert.equal((await service.consumePending()).consumed, true);
  assert.deepEqual(cursors, ["", "bad-99"]);
});
test("recovery inspection is bounded and continues after the last inspected key on the next poll", async () => {
  let pages = 0; const cursors = [];
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async ({ afterCandidateKey }) => {
    cursors.push(afterCandidateKey); pages++;
    return Array.from({ length: 100 }, (_, i) => ({ candidateKey: `${pages}-${i}`, checkpoint: {} }));
  } } });
  assert.equal((await service.consumePending()).consumed, false); assert.equal(pages, 5);
  await service.consumePending(); assert.equal(pages, 10); assert.equal(cursors[5], "5-99");
});
test("stop aborts current recovery, waits for it, and refuses future polls", async () => {
  let started, finish;
  const entered = new Promise(resolve => { started = resolve; });
  let signal;
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async () => [record] },
    workService: { run: async (_id, _run, execution) => {
      signal = execution.signal; started();
      await new Promise(resolve => { finish = resolve; });
      return { ok: false, error: "cancelled" };
    } } });
  const pending = service.consumePending(); await entered;
  let stopped = false;
  const stopping = service.stop().then(() => { stopped = true; });
  assert.equal(signal.aborted, true); await Promise.resolve(); assert.equal(stopped, false);
  assert.equal((await service.consumePending()).consumed, false);
  finish(); await pending; await stopping; assert.equal(stopped, true);
  assert.equal((await service.consumePending()).consumed, false);
});
test("stop during candidate listing prevents a late list from claiming work", async () => {
  let finish;
  const service = createManualEvidenceRecoveryService({ store: { listManualEvidenceRecoveryCandidates: async () => new Promise(resolve => { finish = resolve; }) },
    workService: { run: async () => assert.fail("no claim after stop") } });
  const pending = service.consumePending(); const stopped = service.stop();
  finish([record]); assert.equal((await pending).ok, false); await stopped;
});
test("scheduler waits for evidence shutdown but enforces a bounded grace period", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let deadline, finish, stopped = 0, exited = 0;
  const scheduler = createFinancingRadarWorkerScheduler({
    stopManualEvidence: () => { stopped++; return new Promise(resolve => { finish = resolve; }); },
    setTimeoutFn: (fn, ms) => { assert.equal(ms, 10000); deadline = fn; return 1; }, clearTimeoutFn: () => {},
    log: () => {}, processExit: () => { exited++; }, readEnvFile: async () => assert.fail("no work after stop")
  });
  const pending = scheduler.stop(); await Promise.resolve();
  assert.equal(stopped, 1); assert.equal(exited, 0);
  assert.equal(scheduler.stop(), pending);
  await scheduler.runIfDue("interval");
  deadline(); await pending; assert.equal(exited, 1);
  finish(); await Promise.resolve(); assert.equal(exited, 1);
});
test("scheduler does not start a scan when shutdown occurs during persisted baseline lookup", async () => {
  const { createFinancingRadarWorkerScheduler } = await import("../scripts/financing-radar-worker-scheduler.mjs");
  let finish, entered;
  const reading = new Promise(resolve => { entered = resolve; });
  const scheduler = createFinancingRadarWorkerScheduler({
    readEnvFile: async () => new Map(), refreshProcessEnv: () => {},
    workerConfigReader: { read: () => ({ enabled: true, autoIngestEnabled: false, intervalMs: 1000 }) },
    radarRunner: { isRunning: () => false, runOnce: async () => assert.fail("no late scan") },
    readPersistedLatestRunMs: () => { entered(); return new Promise(resolve => { finish = resolve; }); },
    log: () => {}, processExit: () => {}
  });
  const pending = scheduler.runIfDue("interval"); await reading;
  scheduler.stop(); finish(0); await pending;
});
test("recovery reports source reconciliation failures while preserving candidate recovery and closes scan on stop", async () => {
  const events = [];
  const service = createManualEvidenceRecoveryService({
    sourceRecovery: { consume: async () => { events.push("sources"); return { ok: true, failures: [{ id: "i", error: "missing" }] }; }, stop: async () => events.push("close") },
    store: { listManualEvidenceRecoveryCandidates: async () => { events.push("candidates"); return []; } }
  });
  const result = await service.consumePending(); assert.equal(result.sources.failures.length, 1);
  await service.stop(); assert.deepEqual(events, ["sources", "candidates", "close"]);
});
