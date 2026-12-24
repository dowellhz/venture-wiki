"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHistoricalModelBudgetCheckpoint } = require("../ai/historical-model-budget-checkpoint.js");
const { assertGenericCheckpointAccess } = require("../shared/pipeline-checkpoint-contract.js");
test("historical checkpoint preserves evidence but always marks unknown usage", () => {
  const result = createHistoricalModelBudgetCheckpoint({ taskId: "task", actor: "test", nowMs: 1000,
    historicalDates: ["1970-01-01T00:00:00.100Z"], history: { usageUnknown: false, reference: "original" },
    policy: { maxCalls: 1, maxTokens: 100, maxDurationMs: 1000, outputTokenLimit: 50 } });
  assert.equal(result.checkpoint.startedAt, 100);
  assert.equal(result.checkpoint.migration.history.usageUnknown, true);
  assert.equal(result.checkpoint.migration.history.reference, "original");
  assert.equal(result.checkpoint.migration.recoveryGrant.expiresAt, 2000);
});
test("index ledgers cannot be overwritten through generic checkpoint APIs", () => {
  assert.throws(() => assertGenericCheckpointAccess("index-model-budget-v1:task"), /dedicated owner/);
  assert.throws(() => assertGenericCheckpointAccess("task", "index-model-budget-v1"), /dedicated owner/);
});
