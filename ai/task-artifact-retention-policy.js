"use strict";
const { Result } = require("../shared/result.js");
const { observeModelBudget } = require("./model-budget-observation.js");

function evaluateTaskArtifactRetention(checkpoint, { taskId, nowMs, minimumAgeMs }) {
  const observed = observeModelBudget(checkpoint);
  if (!observed.ok || !observed.retired || observed.taskId !== taskId) return invalid();
  const { startedAt, retiredAt, limits, sourceFingerprint, operations, migrationReserve } = checkpoint;
  if (![startedAt, retiredAt, nowMs, minimumAgeMs].every(Number.isSafeInteger)
    || startedAt < 0 || minimumAgeMs < 86400000 || retiredAt < startedAt
    || !Number.isSafeInteger(startedAt + limits.maxDurationMs)
    || retiredAt < startedAt + limits.maxDurationMs || retiredAt > nowMs
    || typeof sourceFingerprint !== "string" || !sourceFingerprint
    || !operations || typeof operations !== "object" || Array.isArray(operations)) return invalid();
  let calls = migrationReserve?.calls || 0, tokens = migrationReserve?.tokens || 0;
  for (const operation of Object.values(operations)) {
    if (!operation || !Number.isSafeInteger(operation.calls) || operation.calls < 1
      || !Number.isSafeInteger(operation.chargedTokens) || operation.chargedTokens < 0) return invalid();
    calls += operation.calls;
    tokens += operation.chargedTokens;
    if (!Number.isSafeInteger(calls) || !Number.isSafeInteger(tokens)) return invalid();
  }
  if (calls !== observed.usage.chargedCalls || tokens !== observed.usage.chargedTokens) return invalid();
  return Result.ok({ eligible: nowMs - retiredAt >= minimumAgeMs,
    reason: nowMs - retiredAt >= minimumAgeMs ? "retired" : "retention-window" });
}
function invalid() { return Result.fail("Retired budget provenance is incomplete or inconsistent", {
  code: "TASK_ARTIFACT_RETENTION_INVALID_BUDGET", retryable: false
}); }
module.exports = { evaluateTaskArtifactRetention };
