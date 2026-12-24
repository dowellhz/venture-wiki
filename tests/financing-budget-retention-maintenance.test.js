"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingBudgetRetentionMaintenance } = require("../radar-company/financing-budget-retention-maintenance.js");
const config = { enabled: true, minimumAgeMs: 30 * 86400000, limit: 100 };

test("maintenance separates preview from execution and passes bounded policy", async () => {
  const calls = [];
  const service = createFinancingBudgetRetentionMaintenance({ config, store: {
    readRadarModelBudgetRetentionPreview: async params => { calls.push(["preview", params]); return { ok: true, eligible: 2 }; },
    runRadarModelBudgetRetention: async params => { calls.push(["cleanup", params]); return { ok: true, retired: 2 }; }
  } });
  assert.equal((await service.preview()).eligible, 2);
  assert.deepEqual(calls.map(item => item[0]), ["preview"]);
  assert.equal((await service.cleanup()).retired, 2);
  assert.deepEqual(calls[1], ["cleanup", { minimumAgeMs: config.minimumAgeMs, limit: config.limit }]);
});

test("disabled maintenance performs no storage work while missing or failed capabilities stop cleanup", async () => {
  assert.equal((await createFinancingBudgetRetentionMaintenance({ config: { ...config, enabled: false }, store: {} }).cleanup()).skipped, true);
  await assert.rejects(createFinancingBudgetRetentionMaintenance({ config, store: {} }).preview(), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
  for (const value of [null, { ok: false, code: "conflict", error: "cursor changed" }]) {
    const service = createFinancingBudgetRetentionMaintenance({ config, store: { runRadarModelBudgetRetention: async () => value } });
    await assert.rejects(service.cleanup(), { code: value?.code || "RADAR_BUDGET_RETENTION_UNCONFIRMED" });
  }
});
