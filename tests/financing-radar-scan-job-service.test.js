"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createFinancingRadarScanJobService } = require("../radar-company/financing-radar-scan-job-service.js");

test("financing radar scan enqueue is persistent and deduplicates active work", async () => {
  const jobs = [];
  const store = {
    enqueueRadarScanJob: async job => {
      const active = jobs.find(item => ["queued", "running"].includes(item.status));
      if (active) return { ok: true, job: active, duplicate: true };
      jobs.push(job); return { ok: true, job, duplicate: false };
    }
  };
  const service = createFinancingRadarScanJobService({ jobStore: store, id: () => "scan_1" });
  const first = await service.enqueue({ actor: "tester" });
  const second = await service.enqueue({ actor: "tester" });
  assert.equal(first.jobId, "scan_1");
  assert.equal(second.duplicate, true);
  assert.equal(jobs.length, 1);
});

test("financing radar worker claims and completes a persisted scan", async () => {
  const job = { id: "scan_1", type: "financing-radar-scan", status: "queued", version: 0, payload: {} };
  let finalized = null;
  const service = createFinancingRadarScanJobService({
    jobStore: {
      claimRadarScanJob: async ({ leaseId }) => ({ ok: true, claimed: true,
        job: { ...job, status: "running", version: 1, leaseId } }),
      finalizeJob: async (value) => { finalized = value; return value; }
    },
    now: () => "2026-08-12T06:00:00.000Z"
  });
  const result = await service.consumeOne(async () => ({ found: 3 }));
  assert.equal(result.status, "completed");
  assert.deepEqual(finalized.result, { found: 3 });
  assert.equal(finalized.outcome, "completed");
});

test("scan enqueue refuses stores without an atomic queue or an unconfirmed insertion", async () => {
  const unsafe = createFinancingRadarScanJobService({ jobStore: {
    readJobSummaries: async () => assert.fail("legacy scan read/write fallback is forbidden"),
    upsertJob: async () => assert.fail("legacy scan write fallback is forbidden")
  } });
  assert.equal((await unsafe.enqueue()).code, "RADAR_SCAN_QUEUE_UNAVAILABLE");
  const unconfirmed = createFinancingRadarScanJobService({ jobStore: { enqueueRadarScanJob: async () => null } });
  assert.equal((await unconfirmed.enqueue()).ok, false);
});

test("exhausted scans do not execute and unconfirmed finalization cannot report completion", async () => {
  const stopped = createFinancingRadarScanJobService({ jobStore: {
    claimRadarScanJob: async () => ({ ok: true, claimed: false, exhausted: true, job: { status: "failed" } }),
    finalizeJob: async () => assert.fail("not executed")
  } });
  assert.equal((await stopped.consumeOne(() => assert.fail("budget exhausted"))).status, "failed");
  const unconfirmed = createFinancingRadarScanJobService({ jobStore: {
    claimRadarScanJob: async ({ leaseId }) => ({ ok: true, claimed: true, job: { id: "scan", leaseId } }),
    finalizeJob: async () => ({ status: "running", conflict: true })
  } });
  await assert.rejects(unconfirmed.consumeOne(async () => ({ ok: true })), { code: "RADAR_SCAN_FINALIZE_UNCONFIRMED" });
});

test("partial scan failure retains structured result in the terminal job", async () => {
  let finalized;
  const service = createFinancingRadarScanJobService({ jobStore: {
    claimRadarScanJob: async ({ leaseId }) => ({ ok: true, claimed: true, job: { id: "scan", leaseId } }),
    finalizeJob: async value => { finalized = value; return value; }
  } });
  const result = { ok: false, code: "RADAR_SCAN_PARTIAL", error: "partial", found: 1, failures: [{ stage: "search" }] };
  await assert.rejects(service.consumeOne(async () => result), { code: "RADAR_SCAN_PARTIAL" });
  assert.equal(finalized.status, "failed");
  assert.deepEqual(finalized.result, result);
});

test("a persisted retry wait is returned without finalizing failure; an unknown wait cannot fall back to finalization", async () => {
  let confirm = true;
  const service = createFinancingRadarScanJobService({ jobStore: {
    claimRadarScanJob: async ({ leaseId }) => ({ ok: true, claimed: true, job: { id: "scan", leaseId } }),
    deferRadarScanJob: async () => confirm ? { ok: true, deferred: true, job: { id: "scan", status: "queued" } } : null,
    finalizeJob: async () => assert.fail("must not overwrite a possible committed wait")
  } });
  const run = async () => { throw Object.assign(new Error("busy"), { code: "RADAR_SCAN_BUSY" }); };
  assert.equal((await service.consumeOne(run)).status, "queued");
  confirm = false;
  await assert.rejects(service.consumeOne(run), { code: "RADAR_SCAN_DEFER_UNCONFIRMED" });
});
