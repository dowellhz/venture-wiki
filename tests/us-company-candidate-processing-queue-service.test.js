"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyCandidateProcessingQueueService } = require("../us-company/candidate-processing-queue-service.js");
const { createUsCompanyAdminScanRunService } = require("../us-company/admin-scan-run-service.js");

test("candidate processing queues a stable bounded job and restores cancellation when resumed", async () => {
  const queued = [];
  let call;
  const controller = new AbortController();
  const service = createUsCompanyCandidateProcessingQueueService({ now: () => 1800000,
    enqueuePersistedJob: async (...args) => { queued.push(args); return { ok: true }; },
    resumePersistedJobs: async (factory, options) => {
      assert.equal(options.maxResume, 1);
      await factory({ id: "j1", payload: { actor: "worker" } })({ signal: controller.signal });
      return { ok: true };
    }, runAction: async (payload) => { call = payload; } });
  await service.enqueue();
  await service.enqueue();
  assert.equal(queued[0][0], queued[1][0]);
  assert.equal(queued[0][1].maxFailedRetries, 2);
  assert.equal(queued[0][1].payload.resultPersistence, "summary");
  await service.drain();
  assert.equal(call.executeQueued, true);
  controller.abort();
  assert.equal(call.signal.aborted, true);
});

test("candidate processing returns a compact persisted summary", async () => {
  let handlerResult;
  const service = createUsCompanyCandidateProcessingQueueService({
    resumePersistedJobs: async (factory) => {
      handlerResult = await factory({ id: "j1", payload: {} })({ signal: new AbortController().signal });
      return { ok: true };
    },
    runAction: async () => ({
      ok: true,
      action: "enrich-pending",
      message: "processed",
      candidateCount: 12,
      metrics: { active: 0, published: 12 },
      candidates: [{ payload: "large".repeat(10000) }],
      directoryItems: [{ payload: "large".repeat(10000) }]
    })
  });

  await service.drain();

  assert.deepEqual(handlerResult, {
    ok: true,
    action: "enrich-pending",
    message: "processed",
    error: "",
    code: "",
    candidateCount: 12,
    metrics: {
      active: 0, discovered: 0, enriched: 0, ready: 0, ingesting: 0,
      published: 12, linked: 0, archived: 0, failed: 0
    }
  });
});

test("candidate processing waits for a deployment handoff lease instead of failing immediately", async () => {
  let attempts = 0;
  let released = 0;
  let handlerResult;
  const release = async () => { released += 1; };
  const service = createUsCompanyCandidateProcessingQueueService({
    acquireProcessingLease: async () => {
      attempts += 1;
      return attempts === 3 ? release : null;
    },
    processingLeaseRetryOptions: { maxAttempts: 3, baseDelayMs: 0 },
    resumePersistedJobs: async (factory) => {
      handlerResult = await factory({ id: "j1", payload: {} })({ signal: new AbortController().signal });
      return { ok: true };
    },
    runAction: async () => ({ ok: true })
  });

  await service.drain();

  assert.equal(attempts, 3);
  assert.equal(handlerResult.ok, true);
  assert.equal(released, 1);
});

test("candidate processing keeps a bounded capacity failure when the slot stays busy", async () => {
  let attempts = 0;
  let handlerResult;
  const service = createUsCompanyCandidateProcessingQueueService({
    acquireProcessingLease: async () => { attempts += 1; return null; },
    processingLeaseRetryOptions: { maxAttempts: 3, baseDelayMs: 0 },
    resumePersistedJobs: async (factory) => {
      handlerResult = await factory({ id: "j1", payload: {} })({ signal: new AbortController().signal });
      return { ok: true };
    },
    runAction: async () => assert.fail("generation must not run without the lease")
  });

  await service.drain();

  assert.equal(attempts, 3);
  assert.equal(handlerResult.ok, false);
  assert.equal(handlerResult.code, "capacity_busy");
});

test("scan saves running status immediately and completes discovery without waiting for generation", async () => {
  let radar = { config: { autoEnrichEnabled: "1", autoPublishEnabled: "1" }, candidates: [], runs: [] };
  let queued = 0;
  const service = createUsCompanyAdminScanRunService({
    readRadarState: async () => radar, writeRadarState: async (next) => { radar = next; },
    getStatus: async () => ({ latestRun: radar.runs[0] }), audit: { record: async () => {} },
    discoveryService: { discover: async () => {
      assert.equal(radar.runs[0].status, "running");
      assert.equal(radar.runs[0].nextStep, "discover");
      return { candidates: [{ id: "c1", nameEn: "Acme" }], sourceResults: [] };
    } },
    enrichCandidateList: async () => assert.fail("generation must not block discovery"),
    applyAutomation: async () => assert.fail("publication must run from its queue"),
    enqueueCandidateProcessing: async () => { queued += 1; return { ok: true }; }
  });
  const result = await service.runManualScan();
  assert.equal(result.latestRun.status, "succeeded");
  assert.equal(queued, 1);
  assert.equal(radar.candidates[0].id, "c1");
});

test("US processing records a bounded restart before generation and skips exhausted work", async () => {
  const history = [];
  const release = async () => history.push("release");
  release.lease = { taskId: "usRadarCoordination:generation", leaseId: "owned" };
  let attempts = 2;
  const queue = createUsCompanyCandidateProcessingQueueService({
    resumePersistedJobs: async (factory, options) => {
      assert.equal(options.reclaimExpiredLeases, true);
      return factory({ id: "stable", checkpoint: { usRadarRecovery: { attempts } } })({
        signal: new AbortController().signal,
        checkpoint: async patch => { attempts = patch.usRadarRecovery.attempts; history.push(attempts); }
      });
    },
    acquireProcessingLease: async () => release,
    runAction: async payload => {
      assert.equal(queue.isBusy(), true);
      assert.equal(payload.coordinationLease, release.lease);
      history.push(payload.taskId);
      return { ok: true };
    }
  });
  assert.equal((await queue.drain()).ok, true);
  assert.equal(queue.isBusy(), false);
  assert.equal((await queue.drain()).code, "budget_exhausted");
  assert.deepEqual(history, [3, "stable", "release"]);
});

test("queued discovery without new candidates reads only metadata and preserves aggregate counts", async () => {
  const writes = [];
  const service = createUsCompanyAdminScanRunService({
    readRadarState: async options => {
      assert.equal(options.metadataOnly, true);
      return { config: {}, candidates: [], runs: writes.at(-1)?.runs || [],
        candidateTotals: options.includeTotals ? { stored: 1463, enriched: 720 } : undefined };
    },
    writeRadarState: async state => { writes.push(state); },
    getStatus: async () => assert.fail("worker must not load the full directory"),
    enqueueCandidateProcessing: async () => ({ ok: true }),
    discoveryService: { discover: async () => ({ candidates: [], sourceResults: [] }) },
    audit: { record: async () => {} }
  });
  const result = await service.runManualScan({ summaryOnly: true });
  assert.equal(result.latestRun.stored, 1463);
  assert.equal(result.latestRun.enriched, 720);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].runs.length, 1);
  assert.equal(writes[1].runs[0].status, "succeeded");
});
