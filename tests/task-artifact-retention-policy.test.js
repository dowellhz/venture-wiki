"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const { evaluateTaskArtifactRetention } = require("../ai/task-artifact-retention-policy.js");
const context = { taskId: "task", nowMs: 90000000, minimumAgeMs: 86400000 };
function retired() {
  return retireModelBudgetCheckpoint({ version: 1, taskId: "task", startedAt: 100,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 }, calls: [
      { id: "one", attemptId: "job", operation: "research", model: "model", requestRevision: "rev",
        reservedTokens: 100, actualTokens: null, status: "succeeded", startedAt: 200 }
    ] }, { nowMs: 2000, fingerprint: "source" }).checkpoint;
}
test("only verified retirement past the retention window qualifies; unknown usage remains charged", () => {
  const input = retired();
  const original = JSON.stringify(input);
  assert.equal(evaluateTaskArtifactRetention(input, context).eligible, true);
  assert.equal(evaluateTaskArtifactRetention(input, { ...context, nowMs: 3000 }).eligible, false);
  assert.equal(JSON.stringify(input), original);
});
test("invalid retirement provenance and inconsistent consumption fail closed", () => {
  for (const patch of [{ version: 1 }, { taskId: "other" }, { startedAt: -1 }, { retiredAt: 500 },
    { retiredAt: 90000001 }, { sourceFingerprint: "" }, { operations: {} },
    { operations: { research: { calls: 1, chargedTokens: 99 } } }, { chargedCalls: 2 }]) {
    assert.equal(evaluateTaskArtifactRetention({ ...retired(), ...patch }, context).ok, false, JSON.stringify(patch));
  }
  assert.equal(evaluateTaskArtifactRetention(null, context).ok, false);
});
