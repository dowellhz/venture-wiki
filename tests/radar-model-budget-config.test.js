"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getFinancingRadarModelBudgetConfig, getFinancingRadarModelBudgetRetentionConfig } = require("../shared/runtime-config/radar-model-budget-config.js");

test("model budget runtime defaults are bounded and explicit env values override them", () => {
  assert.deepEqual(getFinancingRadarModelBudgetConfig({}), {
    maxCalls: 256, maxTokens: 4000000, maxDurationMs: 172800000, outputTokenLimit: 8192
  });
  const configured = getFinancingRadarModelBudgetConfig({ FINANCING_RADAR_MODEL_BUDGET_MAX_CALLS: "12",
    FINANCING_RADAR_MODEL_BUDGET_MAX_TOKENS: "50000", FINANCING_RADAR_MODEL_BUDGET_DURATION_MS: "60000",
    FINANCING_RADAR_MODEL_OUTPUT_TOKEN_LIMIT: "1000" });
  assert.deepEqual(configured, { maxCalls: 12, maxTokens: 50000, maxDurationMs: 60000, outputTokenLimit: 1000 });
});

test("budget retention config has bounded independent defaults and rejects invalid env", () => {
  assert.deepEqual(getFinancingRadarModelBudgetRetentionConfig({}), { enabled: true, minimumAgeMs: 30 * 86400000, limit: 100 });
  assert.deepEqual(getFinancingRadarModelBudgetRetentionConfig({ FINANCING_RADAR_MODEL_BUDGET_RETENTION_ENABLED: "false",
    FINANCING_RADAR_MODEL_BUDGET_RETENTION_DAYS: "90", FINANCING_RADAR_MODEL_BUDGET_RETENTION_BATCH: "12" }),
  { enabled: false, minimumAgeMs: 90 * 86400000, limit: 12 });
  for (const env of [
    { FINANCING_RADAR_MODEL_BUDGET_RETENTION_ENABLED: "maybe" },
    { FINANCING_RADAR_MODEL_BUDGET_RETENTION_DAYS: "0" },
    { FINANCING_RADAR_MODEL_BUDGET_RETENTION_DAYS: "3651" },
    { FINANCING_RADAR_MODEL_BUDGET_RETENTION_BATCH: "1001" }
  ]) assert.throws(() => getFinancingRadarModelBudgetRetentionConfig(env), TypeError);
});

test("invalid model budget env is rejected instead of silently granting a default quota", () => {
  for (const value of ["-1", "0", "1.5", "Infinity", "bad", String(Number.MAX_SAFE_INTEGER)]) {
    assert.throws(() => getFinancingRadarModelBudgetConfig({ FINANCING_RADAR_MODEL_BUDGET_MAX_CALLS: value }), TypeError);
  }
});
