"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const checkpoint = { version: 1, taskId: "task", startedAt: 100,
  limits: { maxCalls: 10, maxTokens: 1000, maxDurationMs: 1000 }, calls: [
    { id: "one", attemptId: "job", operation: "research", model: "model", requestRevision: "rev",
      reservedTokens: 100, actualTokens: 40, status: "succeeded", startedAt: 200 },
    { id: "two", attemptId: "job", operation: "research", model: "model", requestRevision: "rev",
      reservedTokens: 100, actualTokens: null, status: "succeeded", startedAt: 300 }
  ], operationBudgets: { research: { maxCalls: 3, historicalCalls: 1 } } };

test("retirement retains charged consumption and stage limits without retaining per-call payloads", () => {
  const before = structuredClone(checkpoint);
  const result = retireModelBudgetCheckpoint(checkpoint, { nowMs: 2000, fingerprint: "source" });
  assert.equal(result.retired, true);
  assert.equal(result.checkpoint.chargedCalls, 2);
  assert.equal(result.checkpoint.chargedTokens, 140);
  assert.equal(result.checkpoint.recordedActualTokens, 40);
  assert.equal(result.checkpoint.unknownUsageCalls, 1);
  assert.equal(result.checkpoint.calls, undefined);
  assert.equal(result.checkpoint.operations.research.chargedTokens, 140);
  assert.deepEqual(result.checkpoint.operationBudgets, checkpoint.operationBudgets);
  assert.deepEqual(checkpoint, before);
});

test("live windows and uncertain calls retain their original ledger", () => {
  assert.equal(retireModelBudgetCheckpoint(checkpoint, { nowMs: 1000, fingerprint: "source" }).retired, false);
  for (const status of ["reserved", "uncertain"]) {
    const value = structuredClone(checkpoint);
    value.calls[0] = { ...value.calls[0], status, actualTokens: null };
    assert.equal(retireModelBudgetCheckpoint(value, { nowMs: 2000, fingerprint: "source" }).retired, false);
  }
  assert.equal(retireModelBudgetCheckpoint({ ...checkpoint, limits: {} }, { nowMs: 2000, fingerprint: "source" }).ok, false);
});

test("bounded maintenance can conservatively retire abandoned reserved and uncertain calls", () => {
  const value = structuredClone(checkpoint);
  value.calls[0] = { ...value.calls[0], status: "reserved", actualTokens: null };
  value.calls[1] = { ...value.calls[1], status: "uncertain", actualTokens: null };
  const result = retireModelBudgetCheckpoint(value, {
    nowMs: 2000, fingerprint: "abandoned", allowIncomplete: true
  });
  assert.equal(result.retired, true);
  assert.equal(result.checkpoint.chargedCalls, 2);
  assert.equal(result.checkpoint.chargedTokens, 200);
  assert.equal(result.checkpoint.unknownUsageCalls, 2);
  assert.equal(result.checkpoint.reservedCalls, 1);
  assert.equal(result.checkpoint.uncertainCalls, 1);
});

test("unknown historical reserve stays charged after retirement", () => {
  const { createFinancingModelBudgetInitializationService } = require("../radar-company/financing-model-budget-initialization-service.js");
  const initial = createFinancingModelBudgetInitializationService({ now: () => 100,
    getPolicy: () => ({ maxCalls: 10, maxTokens: 1000, maxDurationMs: 1000, outputTokenLimit: 100 })
  }).initialize({ identity: { taskId: "task" } }).checkpoint;
  const retired = retireModelBudgetCheckpoint(initial, { nowMs: 2000, fingerprint: "source" }).checkpoint;
  assert.equal(retired.chargedCalls, 10);
  assert.equal(retired.chargedTokens, 1000);
  assert.equal(retired.migrationReserve.usageUnknown, true);
  assert.deepEqual(retired.migration, initial.migration);
});
