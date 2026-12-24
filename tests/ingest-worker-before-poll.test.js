"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIngestWorkerService
} = require("../ingest/ingest-worker-service.js");

test("ingest worker starts lightweight maintenance before reading runnable jobs", async () => {
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: {
      activeCount: () => 0,
      resume: async () => {
        calls.push("resume");
        return { ok: true, resumed: [], staleJobs: [] };
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => {
        calls.push("read-jobs");
        return [];
      }
    },
    beforePoll: async () => calls.push("maintenance"),
    log: () => {},
    reportError: () => {}
  });

  await worker.poll();

  assert.deepEqual(calls, ["maintenance", "read-jobs", "resume"]);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(overrides = {}) {
  let resumed = 0;
  const worker = createIngestWorkerService({
    lifecycle: {
      activeCount: () => 0,
      resume: async () => { resumed += 1; return { resumed: [] }; },
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true })
    },
    persistentJobStore: { readRunnableJobs: async () => [] },
    ...overrides
  });
  return { worker, resumed: () => resumed };
}

test("slow maintenance does not block claiming and is never started twice", async () => {
  const maintenance = deferred();
  let calls = 0;
  let nowMs = Date.parse("2026-09-28T00:00:00Z");
  const { worker, resumed } = fixture({
    now: () => new Date(nowMs).toISOString(),
    beforePoll: () => { calls += 1; return maintenance.promise; }
  });
  await worker.poll();
  nowMs += 60000;
  await worker.poll();
  assert.equal(resumed(), 2);
  assert.equal(calls, 1);
  assert.equal(worker.getSchedulingStatus().maintenanceAgeMs, 60000);
  maintenance.resolve();
  await maintenance.promise;
});

test("maintenance failure is observable and cannot prevent claiming", async () => {
  const errors = [];
  const { worker, resumed } = fixture({
    beforePoll: async () => { throw new Error("scheduler unavailable"); },
    reportError: error => errors.push(error.message)
  });
  await worker.poll();
  assert.equal(resumed(), 1);
  assert.deepEqual(errors, ["scheduler unavailable"]);
  assert.equal(worker.getSchedulingStatus().maintenanceError, "scheduler unavailable");
});

test("overlapping polls share one claim operation and subsequent polls recover", async () => {
  const read = deferred();
  const { worker, resumed } = fixture({ persistentJobStore: { readRunnableJobs: () => read.promise } });
  const first = worker.poll();
  const second = worker.poll();
  assert.equal(first, second);
  read.resolve([]);
  await Promise.all([first, second]);
  assert.equal(resumed(), 1);
  assert.equal(worker.getSchedulingStatus().skippedPolls, 1);
  await worker.poll();
  assert.equal(resumed(), 2);
});

test("shutdown while reading the queue prevents a late claim and aborts maintenance signal", async () => {
  const read = deferred();
  let signal;
  const { worker, resumed } = fixture({
    persistentJobStore: { readRunnableJobs: () => read.promise },
    beforePoll: async input => { signal = input.signal; }
  });
  const polling = worker.poll();
  await Promise.resolve();
  await Promise.resolve();
  await worker.shutdown("test");
  read.resolve([]);
  await polling;
  assert.equal(resumed(), 0);
  assert.equal(signal.aborted, true);
});

test("a rejected claim releases the poll guard and records the failure", async () => {
  let attempts = 0;
  const { worker } = fixture({ lifecycle: {
    activeCount: () => 0,
    resume: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("claim unavailable");
      return { resumed: ["job"], claimConflicts: ["other-job"] };
    }
  } });
  await assert.rejects(worker.poll(), /claim unavailable/);
  assert.equal(worker.getSchedulingStatus().polling, false);
  assert.equal(worker.getSchedulingStatus().lastClaim.error, "claim unavailable");
  await worker.poll();
  assert.equal(attempts, 2);
  assert.equal(worker.getSchedulingStatus().lastClaim.conflicts, 1);
  assert.equal(worker.getSchedulingStatus().lastClaim.error, "");
});


test("worker forwards scheduling measurements to the injected durable audit sink at bounded frequency", async () => {
  let at = Date.parse("2026-09-29T00:00:00Z");
  const audits = [];
  const worker = createIngestWorkerService({ now: () => new Date(at).toISOString(),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail: structuredClone(detail) }),
    lifecycle: { activeCount: () => 0, cleanup: async () => ({}),
      resume: async () => { at += 20; return { resumed: [], claimConflicts: ["conflict"], staleJobs: [] }; } },
    persistentJobStore: { readRunnableJobs: async () => [], readJobSummaries: async () => [] },
    beforePoll: async () => {}, reportError: error => { throw error; }
  });
  await worker.poll();
  await worker.poll();
  assert.equal(audits.filter(item => item.type === "ingest.queue.metrics").length, 1);
  at += 60000;
  await worker.poll();
  const metrics = audits.filter(item => item.type === "ingest.queue.metrics");
  assert.equal(metrics.length, 2);
  assert.equal(metrics[1].detail.worker.lastClaim.durationMs, 20);
  assert.equal(metrics[1].detail.worker.lastClaim.conflicts, 1);
  assert.equal(typeof metrics[1].detail.worker.maintenanceDurationMs, "number");
  assert.equal(metrics[1].detail.worker.maintenanceError, "");
});


test("a saturated worker observes queues once per minute without claiming or polling storage each tick", async () => {
  let at = Date.parse("2026-09-29T00:00:00Z");
  let reads = 0;
  const audits = [];
  const worker = createIngestWorkerService({ now: () => new Date(at).toISOString(), concurrency: 1,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    lifecycle: { activeCount: () => 1, cleanup: async () => ({}), resume: () => assert.fail("no free capacity") },
    persistentJobStore: { readRunnableJobs: async () => { reads++; return [{ id: "waiting", type: "ingest-materials",
      status: "queued", createdAt: "2026-09-28T23:00:00Z" }]; }, readJobSummaries: async () => [] }
  });
  await worker.poll(); await worker.poll();
  assert.equal(reads, 1);
  at += 60000; await worker.poll();
  assert.equal(reads, 2);
  const metrics = audits.filter(event => event.type === "ingest.queue.metrics");
  assert.equal(metrics.length, 2);
  assert.equal(metrics[0].detail.worker.activeCount, 1);
  assert.equal(metrics[0].detail.worker.concurrency, 1);
  assert.equal(metrics[0].detail.jobTypes[0].queued, 1);
});

test("startup pool acquisition timeout is reported and the next scheduled poll can resume work", async () => {
  const errors = [];
  const timers = [];
  let attempts = 0;
  const busy = Object.assign(new Error("timeout exceeded when trying to connect"), { postgresFailure: "acquire_timeout" });
  const { worker } = fixture({
    lifecycle: {
      cleanup: async () => ({}), activeCount: () => 0,
      resume: async () => {
        if (++attempts === 1) throw busy;
        return { resumed: [], staleJobs: [] };
      }
    },
    setTimer: tick => { timers.push(tick); return 1; },
    reportError: error => errors.push(error)
  });
  await worker.start();
  assert.equal(attempts, 1);
  assert.deepEqual(errors, [busy]);
  assert.equal(timers.length, 1);
  await timers[0]();
  assert.equal(attempts, 2);
  assert.equal(timers.length, 1);
});

test("other first poll errors still fail worker startup", async () => {
  const { worker } = fixture({
    lifecycle: { cleanup: async () => ({}), activeCount: () => 0, resume: async () => { throw new Error("invalid schema"); } },
    setTimer: () => assert.fail("invalid startup must not schedule polling")
  });
  await assert.rejects(worker.start(), /invalid schema/);
});
