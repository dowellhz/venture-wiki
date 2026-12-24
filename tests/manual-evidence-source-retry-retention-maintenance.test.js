"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createManualEvidenceSourceRetryRetentionMaintenance
} = require("../radar-company/manual-evidence-source-retry-retention-maintenance.js");

const config = { enabled: true, minimumAgeMs: 30 * 86400000, limit: 100 };

test("source retry retention forwards bounded preview and cleanup policies", async () => {
  const calls = [];
  const service = createManualEvidenceSourceRetryRetentionMaintenance({ config, store: {
    readManualEvidenceSourceRetryRetentionPreview: async options => { calls.push(["preview", options]); return { ok: true, eligible: 2 }; },
    runManualEvidenceSourceRetryRetention: async options => { calls.push(["cleanup", options]); return { ok: true, retired: 2 }; }
  } });
  assert.equal((await service.preview()).eligible, 2);
  assert.equal((await service.cleanup()).retired, 2);
  assert.deepEqual(calls, [["preview", { minimumAgeMs: config.minimumAgeMs, limit: 100 }],
    ["cleanup", { minimumAgeMs: config.minimumAgeMs, limit: 100 }]]);
});

test("source retry retention fails closed for missing or unconfirmed storage", async () => {
  assert.equal((await createManualEvidenceSourceRetryRetentionMaintenance({ config: { enabled: false }, store: {} }).cleanup()).skipped, true);
  await assert.rejects(createManualEvidenceSourceRetryRetentionMaintenance({ config, store: {} }).cleanup(),
    { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
  await assert.rejects(createManualEvidenceSourceRetryRetentionMaintenance({ config,
    store: { runManualEvidenceSourceRetryRetention: async () => null } }).cleanup(),
  { code: "RADAR_SOURCE_RETRY_RETENTION_UNCONFIRMED" });
});
