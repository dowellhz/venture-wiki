"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  startRecommendationDrain
} = require("../server/server-lifecycle.js");

test("recommendation drain stays disabled until its worker flag is enabled", () => {
  assert.equal(startRecommendationDrain({
    recommendationService: {
      runOnce: async () => ({ ok: true }),
      isWorkerEnabled: () => false
    }
  }), null);
});

test("recommendation drain reconciles only when enabled and then consumes tasks", async () => {
  const calls = [];
  let scheduled = null;
  const drain = startRecommendationDrain({
    recommendationService: {
      isWorkerEnabled: () => true,
      isReconciliationEnabled: () => true,
      reconcile: async () => {
        calls.push("reconcile");
        return { ok: true, enqueued: 2 };
      },
      runOnce: async () => {
        calls.push("run");
        return { ok: true, completed: 1 };
      }
    },
    setIntervalImpl: (handler, intervalMs) => {
      scheduled = { handler, intervalMs };
      return { unref() {} };
    },
    now: () => Date.parse("2026-07-31T00:00:00.000Z")
  });

  await drain.initial;

  assert.deepEqual(calls, ["reconcile", "run"]);
  assert.equal(scheduled.intervalMs, 10_000);
});
