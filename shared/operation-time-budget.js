"use strict";

const DEFAULT_COMPANY_GENERATION_BUDGET_MS = 15 * 60 * 1000;

function createOperationTimeBudget({
  durationMs = DEFAULT_COMPANY_GENERATION_BUDGET_MS,
  now = Date.now
} = {}) {
  const startedAtMs = Number(now());
  const boundedDurationMs = Math.max(1, Number(durationMs) || DEFAULT_COMPANY_GENERATION_BUDGET_MS);
  const deadlineAtMs = startedAtMs + boundedDurationMs;
  return {
    startedAtMs,
    deadlineAtMs,
    durationMs: boundedDurationMs,
    remainingMs: () => Math.max(0, deadlineAtMs - Number(now())),
    expired: () => Number(now()) >= deadlineAtMs,
    snapshot: () => ({
      startedAt: new Date(startedAtMs).toISOString(),
      deadlineAt: new Date(deadlineAtMs).toISOString(),
      durationMs: boundedDurationMs,
      remainingMs: Math.max(0, deadlineAtMs - Number(now()))
    })
  };
}

function limitTimeoutToOperationBudget(context = {}, requestedTimeoutMs = 0) {
  const requested = Math.max(1, Number(requestedTimeoutMs) || 1);
  const budget = context.companyGenerationBudget;
  if (!budget?.remainingMs) return requested;
  const remaining = Math.floor(Number(budget.remainingMs()) || 0);
  if (remaining <= 0) throw createOperationBudgetExceededError(budget);
  return Math.max(1, Math.min(requested, remaining));
}

function createOperationBudgetExceededError(budget = null) {
  const snapshot = budget?.snapshot?.() || {};
  const error = new Error("company generation time budget exhausted");
  error.name = "OperationTimeBudgetExceededError";
  error.code = "OPERATION_TIME_BUDGET_EXCEEDED";
  error.budget = snapshot;
  return error;
}

function isOperationBudgetExceededError(error) {
  return error?.code === "OPERATION_TIME_BUDGET_EXCEEDED";
}

module.exports = {
  DEFAULT_COMPANY_GENERATION_BUDGET_MS,
  createOperationBudgetExceededError,
  createOperationTimeBudget,
  isOperationBudgetExceededError,
  limitTimeoutToOperationBudget
};
