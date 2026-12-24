"use strict";

function buildCandidateBudgetWait(previous, failure, at, retryDelayMs) {
  const timestamp = at.toISOString();
  const count = previous == null ? 0 : previous.attempts;
  const startedAt = previous == null ? timestamp : previous.startedAt;
  const startMs = Date.parse(startedAt);
  const valid = Number.isSafeInteger(count) && count >= 0 && Number.isFinite(startMs) && startMs <= at.getTime();
  const attempts = valid ? count + 1 : count;
  const exhausted = ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED"].includes(failure.code)
    || previous?.exhausted === true || !valid || attempts >= 3 || at.getTime() - startMs >= 7 * 86400000;
  return {
    nextRetryAt: exhausted ? "" : new Date(at.getTime() + retryDelayMs).toISOString(),
    budgetWait: { attempts, startedAt, maxAttempts: 3, exhausted, updatedAt: timestamp,
      code: failure.code || "RADAR_MODEL_BUDGET_UNAVAILABLE", error: failure.error }
  };
}

function isCandidateModelBudgetFailure(failure) {
  return typeof failure?.code === "string"
    && (failure.code.startsWith("MODEL_BUDGET_") || failure.code.startsWith("MODEL_OPERATION_BUDGET_"));
}

module.exports = { buildCandidateBudgetWait, isCandidateModelBudgetFailure };
