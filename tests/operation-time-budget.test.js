"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createOperationTimeBudget,
  isOperationBudgetExceededError,
  limitTimeoutToOperationBudget
} = require("../shared/operation-time-budget.js");

test("operation time budget caps request timeout and exposes its deadline", () => {
  let nowMs = Date.parse("2026-08-02T00:00:00.000Z");
  const budget = createOperationTimeBudget({ durationMs: 1000, now: () => nowMs });

  assert.equal(limitTimeoutToOperationBudget({ companyGenerationBudget: budget }, 5000), 1000);
  nowMs += 750;
  assert.equal(limitTimeoutToOperationBudget({ companyGenerationBudget: budget }, 5000), 250);
  assert.equal(budget.snapshot().deadlineAt, "2026-08-02T00:00:01.000Z");
});

test("operation time budget raises a typed error after exhaustion", () => {
  let nowMs = 100;
  const budget = createOperationTimeBudget({ durationMs: 10, now: () => nowMs });
  nowMs = 111;

  assert.throws(
    () => limitTimeoutToOperationBudget({ companyGenerationBudget: budget }, 5000),
    (error) => isOperationBudgetExceededError(error)
  );
});
