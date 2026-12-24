"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { observeModelBudget } = require("../ai/model-budget-observation.js");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const { createFinancingModelBudgetInitializationService } = require("../radar-company/financing-model-budget-initialization-service.js");
function ledger() {
  const checkpoint = createFinancingModelBudgetInitializationService({ now: () => 100,
    getPolicy: () => ({ maxCalls: 10, maxTokens: 1000, maxDurationMs: 1000, outputTokenLimit: 100 })
  }).initialize({ identity: { taskId: "task" } }).checkpoint;
  checkpoint.calls = ["reserved", "uncertain", "succeeded", "succeeded"].map((status, index) => ({
    id: String(index), attemptId: "job", operation: "research", model: "model", requestRevision: "rev",
    reservedTokens: 100, actualTokens: index === 3 ? 40 : null, status, startedAt: 200
  }));
  return checkpoint;
}
test("observation separates measured usage, pending calls and unknown historical reserve", () => {
  const input = ledger();
  const before = structuredClone(input);
  const result = observeModelBudget(input);
  assert.equal(result.ok, true);
  assert.deepEqual(result.usage, { chargedCalls: 14, chargedTokens: 1340, recordedActualTokens: 40,
    knownUsageCalls: 1, unknownUsageCalls: 13, reservedCalls: 1, uncertainCalls: 1,
    succeededWithoutUsageCalls: 1, historicalReservedCalls: 10, historicalReservedTokens: 1000, conservativeTokens: 1300 });
  assert.deepEqual(result.limits, input.limits);
  result.limits.maxCalls = 1;
  assert.deepEqual(input, before);
});
test("retirement preserves observation totals without double counting migration reserve", () => {
  const input = ledger();
  input.calls.forEach(call => { call.status = "succeeded"; });
  const retired = retireModelBudgetCheckpoint(input, { nowMs: 2000, fingerprint: "hash" });
  assert.equal(retired.retired, true);
  assert.deepEqual(observeModelBudget(retired.checkpoint).usage, observeModelBudget(input).usage);
});
test("zero measured tokens are known; invalid and overflowing totals are not reported as zero", () => {
  const input = ledger();
  input.calls[3].actualTokens = 0;
  assert.equal(observeModelBudget(input).usage.knownUsageCalls, 1);
  input.calls[0].actualTokens = 5;
  assert.equal(observeModelBudget(input).ok, false);
  const retired = { version: 2, kind: "retired-model-budget", taskId: "task", limits: ledger().limits,
    chargedCalls: 1, unknownUsageCalls: 2, chargedTokens: 10, recordedActualTokens: 0 };
  assert.equal(observeModelBudget(retired).ok, false);
  const overflow = ledger();
  overflow.calls[3].actualTokens = Number.MAX_SAFE_INTEGER;
  assert.equal(observeModelBudget(overflow).ok, false);
});
