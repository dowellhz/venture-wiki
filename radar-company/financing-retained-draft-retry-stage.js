"use strict";

const { readRetainedDraftRepairBudget } = require("./financing-retained-draft-repair-budget.js");

function isRecoveryStageExhausted(recovery, stage, configuredMaxAttempts) {
  const budget = readRetainedDraftRepairBudget(recovery, stage, configuredMaxAttempts);
  return budget.attempts >= budget.maxAttempts;
}

function isScheduledRecoveryBlockedByBudget(candidate, config = {}) {
  const recovery = candidate.autoIngestReviewRecovery;
  return Boolean(recovery?.repairPlan?.requiresBodyRepair)
    && isRecoveryStageExhausted(recovery, "gate_reaudit", config.retainedDraftRepairMaxAttempts);
}

function resolveRetainedDraftRetryStage(recovery, plan, configuredMaxAttempts) {
  const validationExhausted = Boolean(plan.requiresBodyRepair)
    && isRecoveryStageExhausted(recovery, "gate_reaudit", configuredMaxAttempts);
  return {
    validationExhausted,
    retryStage: validationExhausted ? "gate_reaudit" : plan.stage
  };
}

module.exports = {
  isRecoveryStageExhausted,
  isScheduledRecoveryBlockedByBudget,
  resolveRetainedDraftRetryStage
};
