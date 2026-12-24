"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRadarBusinessHealthService } = require("../us-company/radar-business-health-service.js");

test("business health exposes durable worker and delivery state without treating audit as Feishu", async () => {
  const calls = [];
  const service = createRadarBusinessHealthService({ now: () => Date.parse("2026-09-07T01:00:00Z"),
    coordination: { acquire: async (owner) => { calls.push(owner); return async () => calls.push("released"); } },
    store: { readLatestPipelineCheckpoint: async ({ ownerId }) => ({
      updated_at: "2026-09-07T00:59:00Z", lease_expires_at: ownerId === "scan" ? "2026-09-07T01:01:00Z" : null,
      data: { alerts: { a: { alert: { code: "zero" }, status: "pending", attempts: 2, error: "offline" } } }
    }) } });
  await service.recordHeartbeat();
  assert.deepEqual(calls, ["worker-heartbeat", "released"]);
  const health = await service.readHealth();
  assert.equal(health.scan.active, true);
  assert.equal(health["worker-heartbeat"].stale, false);
  assert.equal(health["health-alerts"].channel, "audit");
  assert.equal(health["health-alerts"].deliveries[0].error, "offline");
});
