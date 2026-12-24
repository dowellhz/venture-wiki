"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingArtifactRetentionMaintenance } = require("../radar-company/financing-artifact-retention-maintenance.js");
const config = { enabled: true, minimumAgeMs: 2592000000, limit: 10, maxBytes: 67108864 };
test("maintenance separates preview and cleanup and forwards original bounded configuration", async () => {
  const calls = [];
  const service = createFinancingArtifactRetentionMaintenance({ config, store: {
    readTaskArtifactRetentionPreview: async options => { calls.push(["preview", options]); return { ok: true, eligibleBytes: 20 }; },
    cleanupTaskArtifacts: async options => { calls.push(["cleanup", options]); return { ok: true, deletedBytes: 20 }; }
  } });
  assert.equal((await service.preview()).eligibleBytes, 20);
  assert.equal(calls.length, 1);
  assert.equal((await service.cleanup()).deletedBytes, 20);
  assert.deepEqual(calls.map(([method]) => method), ["preview", "cleanup"]);
  assert.deepEqual(calls[1][1], { minimumAgeMs: config.minimumAgeMs, limit: 10, maxBytes: 67108864 });
});
test("disabled maintenance skips all IO; missing capability and unconfirmed cleanup remain visible", async () => {
  assert.equal((await createFinancingArtifactRetentionMaintenance({ config: { enabled: false }, store: {} }).cleanup()).skipped, true);
  await assert.rejects(createFinancingArtifactRetentionMaintenance({ config, store: {} }).cleanup(), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
  await assert.rejects(createFinancingArtifactRetentionMaintenance({ config, store: { cleanupTaskArtifacts: async () => null } }).cleanup(), { code: "TASK_ARTIFACT_RETENTION_UNCONFIRMED" });
});
