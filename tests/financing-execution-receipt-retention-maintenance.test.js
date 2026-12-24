"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createFinancingExecutionReceiptRetentionMaintenance
} = require("../radar-company/financing-execution-receipt-retention-maintenance.js");

const config = { enabled: true, minimumAgeMs: 2592000000, limit: 10, maxBytes: 67108864 };

test("execution receipt maintenance separates preview and cleanup with bounded policy", async () => {
  const calls = [];
  const service = createFinancingExecutionReceiptRetentionMaintenance({ config, store: {
    readRadarExecutionReceiptRetentionPreview: async options => {
      calls.push(["preview", options]);
      return { ok: true, eligible: 2 };
    },
    cleanupRadarExecutionReceipts: async options => {
      calls.push(["cleanup", options]);
      return { ok: true, deleted: 2 };
    }
  } });
  assert.equal((await service.preview()).eligible, 2);
  assert.equal((await service.cleanup()).deleted, 2);
  assert.deepEqual(calls, [
    ["preview", { minimumAgeMs: config.minimumAgeMs, limit: config.limit }],
    ["cleanup", { minimumAgeMs: config.minimumAgeMs, limit: config.limit }]
  ]);
});

test("disabled, missing and unconfirmed execution receipt retention remain explicit", async () => {
  assert.equal((await createFinancingExecutionReceiptRetentionMaintenance({
    config: { enabled: false }, store: {}
  }).cleanup()).skipped, true);
  await assert.rejects(createFinancingExecutionReceiptRetentionMaintenance({ config, store: {} }).cleanup(), {
    code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE"
  });
  await assert.rejects(createFinancingExecutionReceiptRetentionMaintenance({ config, store: {
    cleanupRadarExecutionReceipts: async () => null
  } }).cleanup(), { code: "RADAR_EXECUTION_RECEIPT_RETENTION_UNCONFIRMED" });
});
