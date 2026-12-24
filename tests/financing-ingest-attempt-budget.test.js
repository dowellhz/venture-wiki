"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { financingIngestAttemptLimit, inspectFinancingIngestAttemptBudget, applyFinancingIngestReopenBudget } = require("../radar-company/financing-ingest-attempt-budget.js");

test("attempt budget preserves historical counts and only accepts an explicit larger limit", () => {
  const candidate = { autoIngestAttempts: 3, autoIngestDraftId: "draft" };
  assert.equal(inspectFinancingIngestAttemptBudget(candidate, { autoIngestMaxAttempts: 3 }).ok, false);
  assert.equal(inspectFinancingIngestAttemptBudget(candidate, { autoIngestMaxAttempts: "4" }).ok, true);
  assert.equal(candidate.autoIngestAttempts, 3);
  assert.equal(candidate.autoIngestDraftId, "draft");
  assert.equal(financingIngestAttemptLimit({ autoIngestMaxAttempts: Infinity }), 2);
});

test("invalid historical counts cannot silently become a fresh attempt allowance", () => {
  for (const attempts of [-1, 1.5, "unknown", Infinity]) {
    assert.equal(inspectFinancingIngestAttemptBudget({ autoIngestAttempts: attempts }).code, "RADAR_ATTEMPT_BUDGET_UNCERTAIN");
  }
  assert.equal(inspectFinancingIngestAttemptBudget({}).attempts, 0);
});

test("repaired candidates remain visible and cannot reopen exhausted or uncertain historical budgets", () => {
  for (const attempts of [3, -1, "unknown"]) {
    const candidate = { autoIngestAttempts: attempts, autoIngestDraftId: "draft", autoIngestTaskId: "stable",
      sourceText: "new verified evidence", workflow: { stage: "ready_for_ingest", outcome: "pending" } };
    const guarded = applyFinancingIngestReopenBudget(candidate, { autoIngestMaxAttempts: 3 }, "2026-09-28T00:00:00Z");
    assert.equal(guarded.autoIngestAttempts, attempts);
    assert.equal(guarded.autoIngestDraftId, "draft");
    assert.equal(guarded.autoIngestTaskId, "stable");
    assert.equal(guarded.sourceText, "new verified evidence");
    assert.equal(guarded.autoIngestDisposition, "budget-waiting");
    assert.equal(guarded.workflow.blockingCode, attempts === 3 ? "RADAR_ATTEMPT_BUDGET_EXHAUSTED" : "RADAR_ATTEMPT_BUDGET_UNCERTAIN");
    assert.equal(candidate.workflow.outcome, "pending");
  }
  const candidate = { autoIngestAttempts: 3, workflow: { stage: "ready_for_ingest", outcome: "pending" } };
  assert.equal(applyFinancingIngestReopenBudget(candidate, { autoIngestMaxAttempts: 4 }), candidate);
});
