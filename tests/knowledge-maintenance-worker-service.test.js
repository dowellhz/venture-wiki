"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createKnowledgeMaintenanceWorkerService
} = require("../workflow-runtime/knowledge-maintenance-worker-service.js");

test("knowledge maintenance worker drains immediately and accumulates delivery health", async () => {
  const timers = [];
  const health = [];
  const service = createKnowledgeMaintenanceWorkerService({
    dispatcher: {
      drainOnce: async () => Result.ok({ claimed: 2, delivered: 1, retried: 1, deadLettered: 0 }),
      getHealth: async () => ({ pending: 3, deadLetter: 0, oldestUndeliveredAgeMs: 2000 })
    },
    workerId: "maintenance-1",
    healthStore: { update: async (snapshot) => health.push(snapshot) },
    setTimer: (callback, ms) => { timers.push({ callback, ms }); return 1; },
    clearTimer: () => {}
  });

  await service.start();
  assert.equal(timers[0].ms, 5_000);
  assert.deepEqual(service.getStatus().totals, {
    claimed: 2, delivered: 1, retried: 1, deadLettered: 0
  });
  assert.equal(health.at(-1).state, "running");
  assert.equal(health.at(-1).totals.delivered, 1);
  assert.equal(health.at(-1).queue.pending, 3);

  await timers[0].callback();
  assert.deepEqual(service.getStatus().totals, {
    claimed: 4, delivered: 2, retried: 2, deadLettered: 0
  });
  assert.equal(health.at(-1).totals.delivered, 2);
});

test("knowledge maintenance worker exposes degradation and closes on shutdown", async () => {
  const errors = [];
  const exits = [];
  let closed = 0;
  const service = createKnowledgeMaintenanceWorkerService({
    dispatcher: { drainOnce: async () => Result.fail("database unavailable") },
    workerId: "maintenance-1",
    logger: { error: (...args) => errors.push(args) },
    closeResources: async () => { closed += 1; },
    setTimer: () => 1,
    clearTimer: () => {},
    exit: (code) => exits.push(code)
  });

  await service.start();
  assert.equal(service.getStatus().state, "degraded");
  assert.equal(service.getStatus().lastError, "database unavailable");
  assert.equal(errors.length, 1);
  await service.shutdown("SIGTERM");
  assert.equal(closed, 1);
  assert.deepEqual(exits, [0]);
  assert.equal(service.getStatus().state, "stopped");
});
