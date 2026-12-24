"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  startContentRelationProjectionDrain
} = require("../server/server-lifecycle.js");

test("content relation lifecycle reconciles before draining tasks", async () => {
  const calls = [];
  const timer = startContentRelationProjectionDrain({
    contentRelationService: {
      isWorkerEnabled: () => true,
      isReconciliationEnabled: () => true,
      reconcile: async () => {
        calls.push("reconcile");
        return { ok: true, enqueued: 2 };
      },
      runWorkerOnce: async () => {
        calls.push("drain");
        return { ok: true, completed: 2 };
      }
    },
    jobLogger: { info: () => {}, error: () => {} },
    intervalMs: 60_000
  });

  await new Promise((resolve) => setImmediate(resolve));
  clearInterval(timer);

  assert.deepEqual(calls, ["reconcile", "drain"]);
});

test("content relation lifecycle stays disabled without a worker service", () => {
  assert.equal(startContentRelationProjectionDrain({}), null);
  assert.equal(startContentRelationProjectionDrain({
    contentRelationService: {
      isEnabled: () => false,
      isWorkerEnabled: () => true,
      runWorkerOnce: async () => ({ ok: true })
    }
  }), null);
  assert.equal(startContentRelationProjectionDrain({
    contentRelationService: {
      isEnabled: () => true,
      isWorkerEnabled: () => false,
      runWorkerOnce: async () => ({ ok: true })
    }
  }), null);
});

test("content relation lifecycle can drain explicit tasks without reconciling the full database", async () => {
  const calls = [];
  const timer = startContentRelationProjectionDrain({
    contentRelationService: {
      isWorkerEnabled: () => true,
      isReconciliationEnabled: () => false,
      reconcile: async () => calls.push("reconcile"),
      runWorkerOnce: async () => calls.push("drain")
    },
    jobLogger: { info: () => {}, error: () => {} },
    intervalMs: 60_000
  });

  await new Promise((resolve) => setImmediate(resolve));
  clearInterval(timer);

  assert.deepEqual(calls, ["drain"]);
});
