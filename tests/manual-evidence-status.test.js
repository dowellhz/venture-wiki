"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildManualEvidenceStatus } = require("../radar-company/manual-evidence-status.js");
const candidate = { workflowWork: { checkpoint: { manualEvidence: { stage: "waiting" },
  manualEvidenceProgress: { urls: ["https://source.test/"], completed: [{}], fetchBudget: { version: 1, attempts: [] } } } } };
test("status distinguishes scheduled recovery, exhausted budget, history and completed insufficient evidence", () => {
  const item = structuredClone(candidate), cp = item.workflowWork.checkpoint;
  cp.manualEvidenceRecovery = { attempts: 1, nextAttemptAt: 10000 };
  let result = buildManualEvidenceStatus(item, { nowMs: 100, enabled: true });
  assert.equal(result.state, "scheduled"); assert.equal(result.sourceCount, 1); assert.equal(result.nextRetryAt, new Date(10000).toISOString());
  cp.manualEvidence.code = "MODEL_BUDGET_EXHAUSTED"; assert.equal(buildManualEvidenceStatus(item).state, "budget-exhausted");
  cp.manualEvidence.code = "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED"; assert.equal(buildManualEvidenceStatus(item).state, "history-required");
  cp.manualEvidence = { stage: "evaluated", receipt: { outcome: "saved_waiting_evidence" } };
  assert.equal(buildManualEvidenceStatus(item).state, "insufficient");
});
test("only an active manual lease shows running and paused or exhausted recovery never promises automatic retry", () => {
  const item = structuredClone(candidate), work = item.workflowWork;
  work.purpose = "evaluate_manual_evidence"; work.leaseId = "lease"; work.leaseExpiresAt = new Date(10000).toISOString();
  assert.equal(buildManualEvidenceStatus(item, { nowMs: 100 }).state, "running");
  assert.equal(buildManualEvidenceStatus(item, { nowMs: 20000, enabled: false }).state, "paused");
  work.checkpoint.manualEvidenceRecovery = { attempts: 3, nextAttemptAt: 0 };
  assert.equal(buildManualEvidenceStatus(item, { nowMs: 20000 }).state, "retry-exhausted");
  assert.equal(buildManualEvidenceStatus({}), null);
});
test("unset worker configuration and malformed timestamps do not promise a scheduled retry", () => {
  const item = structuredClone(candidate);
  assert.equal(buildManualEvidenceStatus(item).state, "paused");
  item.workflowWork.checkpoint.manualEvidenceRecovery = { attempts: 1, nextAttemptAt: 1e30 };
  assert.equal(buildManualEvidenceStatus(item, { enabled: true }).state, "waiting");
});
