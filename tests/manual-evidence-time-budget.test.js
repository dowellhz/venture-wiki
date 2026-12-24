"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareManualEvidenceTimeBudget, settleManualEvidenceTimeBudget } = require("../radar-company/manual-evidence-time-budget.js");
const { getManualEvidenceTimeLimits } = require("../shared/runtime-config/manual-evidence-config.js");
const claim = (checkpoint, leaseId = "lease") => ({ work: { candidateKey: "candidate", leaseId, checkpoint } });
test("settled active time excludes scheduling waits and cannot be reset by larger configuration", () => {
  const first = prepareManualEvidenceTimeBudget(claim({}), 1000, 100, 400);
  const settled = settleManualEvidenceTimeBudget(first.budget, "lease", 40).budget;
  const restored = prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: settled }, "next"), 10000, 1e12, 400);
  assert.equal(restored.budget.limitMs, 1000); assert.equal(restored.budget.chargedMs, 440);
  assert.equal(restored.budget.settledMs, 40); assert.equal(restored.budget.uncertainMs, 0);
  assert.equal(prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: settled }, "next"), 30, 1000).code, "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED");
});
test("a crash retains the entire reservation as uncertain usage while the next attempt gets only the remainder", () => {
  const first = prepareManualEvidenceTimeBudget(claim({}), 1000, 100, 600);
  const restored = prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: first.budget }, "next"), 1000, 1e12, 600);
  assert.equal(restored.remainingMs, 400); assert.equal(restored.budget.uncertainMs, 600);
  const settled = settleManualEvidenceTimeBudget(restored.budget, "next", 500).budget;
  assert.equal(settled.chargedMs, 1100);
  assert.equal(prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: settled }, "third"), 1000, 1e12).code, "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED");
});
test("legacy wall-time budgets, unknown history and stale-owner settlements cannot clear usage", () => {
  assert.equal(prepareManualEvidenceTimeBudget(claim({ manualEvidenceProgress: {} }), 1000, 100).code, "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED");
  assert.equal(prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: { version: 1 } }), 1000, 100).code, "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED");
  const budget = prepareManualEvidenceTimeBudget(claim({}), 1000, 100).budget;
  assert.equal(settleManualEvidenceTimeBudget(budget, "other", 20).ok, false);
  assert.equal(settleManualEvidenceTimeBudget(budget, "lease", -1).ok, false);
  assert.equal(prepareManualEvidenceTimeBudget(claim({ manualEvidenceTimeBudget: budget }), 1000, 100).ok, false);
});
test("active-time limits read centralized config and reject unsafe values", () => {
  assert.deepEqual(getManualEvidenceTimeLimits({}), { maxActiveMs: 1800000, maxAttemptMs: 300000 });
  assert.equal(getManualEvidenceTimeLimits({ RADAR_MANUAL_EVIDENCE_MAX_ACTIVE_MS: "60000" }).maxActiveMs, 60000);
  for (const value of ["0", "-1", "NaN", "86400001"]) assert.throws(() => getManualEvidenceTimeLimits({ RADAR_MANUAL_EVIDENCE_MAX_ACTIVE_MS: value }), /Invalid/);
  assert.throws(() => getManualEvidenceTimeLimits({ RADAR_MANUAL_EVIDENCE_MAX_ATTEMPT_MS: "900001" }), /Invalid/);
});
