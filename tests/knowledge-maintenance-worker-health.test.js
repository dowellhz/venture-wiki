"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  readKnowledgeMaintenanceWorkerHealth
} = require("../workflow-runtime/knowledge-maintenance-worker-health.js");

test("knowledge maintenance health distinguishes disabled from missing", () => {
  assert.deepEqual(readKnowledgeMaintenanceWorkerHealth("/missing.json"), {
    status: "disabled",
    state: "disabled",
    stale: false
  });

  const enabled = readKnowledgeMaintenanceWorkerHealth("/missing.json", {
    enabled: true,
    readFileSync: () => {
      const error = new Error("missing");
      error.code = "ENOENT";
      throw error;
    }
  });
  assert.equal(enabled.status, "unavailable");
  assert.equal(enabled.stale, true);
});

test("knowledge maintenance health exposes a fresh worker snapshot", () => {
  const health = readKnowledgeMaintenanceWorkerHealth("/health.json", {
    enabled: true,
    readFileSync: () => JSON.stringify({
      state: "running",
      updatedAt: "2026-10-05T08:00:00.000Z",
      totals: { delivered: 4 }
    }),
    nowMs: Date.parse("2026-10-05T08:00:05.000Z")
  });

  assert.equal(health.status, "running");
  assert.equal(health.stale, false);
  assert.equal(health.totals.delivered, 4);
});
