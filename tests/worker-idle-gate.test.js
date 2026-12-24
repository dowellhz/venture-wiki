const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkerIdleGate, isActiveLock } = require("../storage/jobs/worker-idle-gate.js");

test("worker idle gate defers when foreground jobs are queued or running", async () => {
  const gate = createWorkerIdleGate({
    readJobs: async () => [
      { id: "job1", type: "ingest-materials", status: "succeeded" },
      { id: "job2", type: "entry-regenerate", status: "running" }
    ]
  });

  const result = await gate.checkIdle();

  assert.equal(result.idle, false);
  assert.equal(result.reason, "active-jobs");
  assert.deepEqual(result.activeJobs, [{ id: "job2", type: "entry-regenerate", status: "running" }]);
});

test("worker idle gate defers while batch ingest queue has pending work", async () => {
  const gate = createWorkerIdleGate({
    readJobs: async () => [],
    readBatchQueueOverview: async () => ({ pending: 2, running: 0 })
  });

  const result = await gate.checkIdle();

  assert.equal(result.idle, false);
  assert.equal(result.reason, "batch-ingest-active");
  assert.deepEqual(result.batch, { pending: 2, running: 0 });
});

test("worker idle gate is idle when foreground work is complete", async () => {
  const gate = createWorkerIdleGate({
    readJobs: async () => [{ id: "job1", type: "ingest-materials", status: "failed" }],
    readBatchQueueOverview: async () => ({ pending: 0, running: 0 })
  });

  const result = await gate.checkIdle();

  assert.equal(result.idle, true);
  assert.equal(result.reason, "idle");
});

test("worker idle gate defers on active external worker locks", async () => {
  const gate = createWorkerIdleGate({
    readJobs: async () => [],
    readBatchQueueOverview: async () => ({ pending: 0, running: 0 }),
    readBusySignals: async () => [{ type: "lock-file", file: "radar.lock", pid: process.pid }]
  });

  const result = await gate.checkIdle();

  assert.equal(result.idle, false);
  assert.equal(result.reason, "worker-lock-active");
  assert.equal(result.busySignals[0].file, "radar.lock");
});

test("worker idle gate lock helper ignores stale locks", () => {
  assert.equal(isActiveLock({
    pid: process.pid,
    at: "2026-07-05T00:00:00.000Z"
  }, {
    now: () => Date.parse("2026-07-05T00:10:00.000Z"),
    staleMs: 60 * 1000
  }), false);
});
