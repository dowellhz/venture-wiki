"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { reserveManualEvidenceRecovery } = require("../radar-company/manual-evidence-recovery-policy.js");
const checkpoint = { manualEvidenceProgress: { urls: ["https://source.test/"], fetchBudget: { version: 1, attempts: [] } } };
test("recovery has durable bounded attempts and exponential due time", () => {
  let state = structuredClone(checkpoint), now = 100;
  for (let i = 0; i < 3; i++) {
    const result = reserveManualEvidenceRecovery(state, now);
    assert.equal(result.ok, true); assert.equal(result.recovery.attempts, i + 1);
    state.manualEvidenceRecovery = result.recovery;
    assert.equal(reserveManualEvidenceRecovery(state, now).ok, false);
    now = result.recovery.nextAttemptAt;
  }
  assert.equal(reserveManualEvidenceRecovery(state, now).ok, false);
});
test("completed, unknown history and corrupt recovery records cannot run", () => {
  assert.equal(reserveManualEvidenceRecovery({ ...checkpoint, manualEvidence: { stage: "evaluated" } }).ok, false);
  assert.equal(reserveManualEvidenceRecovery({ manualEvidenceProgress: { urls: ["https://source.test/"] } }).ok, false);
  assert.equal(reserveManualEvidenceRecovery({ ...checkpoint, manualEvidenceRecovery: { attempts: -1, nextAttemptAt: 0 } }).ok, false);
});
test("explicit reevaluation needs its source version but no URL or fetch budget", () => {
  const request = { mode: "reevaluate", sourceSnapshot: { version: 1, ref: "source", digest: "digest" } };
  const result = reserveManualEvidenceRecovery({ manualEvidenceRequest: request }, 100);
  assert.equal(result.ok, true); assert.equal(result.mode, "reevaluate"); assert.deepEqual(result.urls, []);
  assert.equal(reserveManualEvidenceRecovery({ manualEvidenceRequest: { mode: "reevaluate" } }).ok, false);
  assert.equal(reserveManualEvidenceRecovery({ ...checkpoint, manualEvidenceRequest: { mode: "invalid" } }).ok, false);
});

test("legacy waiting checkpoints with exhausted or unknown usage cannot auto-reserve another attempt", () => {
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED",
    "RADAR_EVIDENCE_FETCH_BUDGET_INVALID", "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED", "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED",
    "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED", "RADAR_EVIDENCE_TIME_BUDGET_INVALID"]) {
    assert.equal(reserveManualEvidenceRecovery({ ...checkpoint, manualEvidence: { stage: "waiting", code } }, 100).ok, false, code);
  }
  for (const code of ["HTTP_503", "RADAR_EVIDENCE_TIME_ATTEMPT_EXHAUSTED", "MODEL_BUDGET_STORAGE_UNCONFIRMED"]) {
    assert.equal(reserveManualEvidenceRecovery({ ...checkpoint, manualEvidence: { stage: "waiting", code } }, 100).ok, true, code);
  }
});
