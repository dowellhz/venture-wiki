"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingReportSchedulerRuntime,
  mergeScheduleState
} = require("../scripts/financing-report-scheduler-runtime.js");

const JOB = Object.freeze({
  key: "monthly:ai:2026-10-01",
  kind: "monthly",
  variant: "ai",
  title: "AI 月报",
  from: "2026-09-01",
  to: "2026-10-01"
});

test("durable report scheduler claims and completes without writing file state", async () => {
  const calls = [];
  const runtime = createRuntime({
    manifestService: manifest(calls),
    executeJob: async () => ({ entryId: "monthly_ai" }),
    writeLegacyState: async () => calls.push(["legacy-write"])
  });

  const result = await runtime.tick("test");

  assert.equal(result.ok, true);
  assert.equal(result.jobs[0].status, "completed");
  assert.deepEqual(calls, [
    ["read", JOB.key],
    ["claim", JOB.key],
    ["complete", JOB.key, { entryId: "monthly_ai" }]
  ]);
});

test("durable report scheduler skips a completed or actively leased run", async () => {
  const calls = [];
  const runtime = createRuntime({
    manifestService: {
      ...manifest(calls),
      readScheduleState: async () => ({ lastRuns: {} }),
      claim: async () => ({ ok: true, claimed: false, reason: "running" })
    },
    executeJob: async () => calls.push(["execute"])
  });

  const result = await runtime.tick("test");

  assert.equal(result.jobs[0].status, "skipped");
  assert.deepEqual(calls, []);
});

test("target report scheduler dispatches a persistent job without owning its execution lease", async () => {
  const calls = [];
  const runtime = createRuntime({
    manifestService: null,
    dispatchService: {
      readScheduleState: async (keys) => {
        calls.push(["read-jobs", ...keys]);
        return { lastRuns: {} };
      },
      dispatch: async (job) => {
        calls.push(["dispatch", job.key]);
        return { ok: true, jobId: "job_schedule_1", status: "queued" };
      }
    }
  });

  const result = await runtime.tick("test");

  assert.equal(result.ok, true);
  assert.deepEqual(result.jobs, [{ key: JOB.key, jobId: "job_schedule_1", status: "queued" }]);
  assert.deepEqual(calls, [["read-jobs", JOB.key], ["dispatch", JOB.key]]);
});

test("legacy report scheduler retains failed state for compatibility", async () => {
  const writes = [];
  const runtime = createRuntime({
    durable: false,
    manifestService: null,
    executeJob: async () => { throw new Error("generation failed"); },
    writeLegacyState: async (state) => writes.push(structuredClone(state))
  });

  const result = await runtime.tick("test");

  assert.equal(result.ok, true);
  assert.equal(result.jobs[0].status, "failed");
  assert.equal(writes[0].lastRuns[JOB.key].status, "failed");
  assert.equal(writes[0].lastRuns[JOB.key].error, "generation failed");
});

test("report scheduler aborts active execution after a lease renewal failure", async () => {
  const intervalCallbacks = [];
  let observedAbort = false;
  const service = manifest([]);
  service.renew = async () => ({ ok: false, error: "lease lost" });
  const runtime = createRuntime({
    manifestService: service,
    setIntervalFn: (fn) => {
      intervalCallbacks.push(fn);
      return { unref() {} };
    },
    clearIntervalFn: () => {},
    executeJob: async (_job, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        observedAbort = true;
        reject(signal.reason);
      }, { once: true });
      queueMicrotask(() => intervalCallbacks[0]());
    })
  });

  const result = await runtime.tick("test");

  assert.equal(observedAbort, true);
  assert.equal(result.jobs[0].status, "failed");
});

test("schedule state merge lets durable completion override stale file failure", () => {
  const merged = mergeScheduleState(
    { lastRuns: { [JOB.key]: { status: "failed" } } },
    { lastRuns: { [JOB.key]: { status: "completed" } } }
  );
  assert.equal(merged.lastRuns[JOB.key].status, "completed");
});

function createRuntime(overrides = {}) {
  const durable = overrides.durable !== false;
  return createFinancingReportSchedulerRuntime({
    getConfig: () => ({ enabled: "1" }),
    normalizeConfig: (value) => value,
    collectDueJobs: (_config, state) => state.lastRuns?.[JOB.key]?.status === "completed" ? [] : [JOB],
    executeJob: overrides.executeJob,
    readLegacyState: overrides.readLegacyState || (async () => ({ lastRuns: {} })),
    writeLegacyState: overrides.writeLegacyState || (async () => {}),
    manifestService: overrides.manifestService,
    dispatchService: overrides.dispatchService,
    durable,
    now: () => new Date("2026-10-01T02:00:00.000Z"),
    logger: { info() {}, error() {} },
    setIntervalFn: overrides.setIntervalFn || (() => ({ unref() {} })),
    clearIntervalFn: overrides.clearIntervalFn || (() => {})
  });
}

function manifest(calls) {
  return {
    readScheduleState: async (keys) => {
      calls.push(["read", ...keys]);
      return { lastRuns: {} };
    },
    claim: async (job) => {
      calls.push(["claim", job.key]);
      return { ok: true, claimed: true, leaseToken: "lease-token" };
    },
    renew: async () => ({ ok: true, renewed: true }),
    complete: async (key, _token, checkpoint) => {
      calls.push(["complete", key, checkpoint]);
      return { ok: true, applied: true };
    },
    fail: async (key) => {
      calls.push(["fail", key]);
      return { ok: true, applied: true };
    }
  };
}
