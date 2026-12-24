"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceSourceIntent } = require("../radar-company/manual-evidence-source-intent.js");
const { planManualEvidenceStageRecovery } = require("../radar-company/manual-evidence-stage-recovery.js");
function fixture() {
  const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64), urls: ["https://one.test/"],
    completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [], fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
  const digest = "c".repeat(64), snapshot = { version: 1, ref: `financing-radar-sources/${"d".repeat(24)}-${digest}.txt`, digest, byteSize: 10 };
  const intent = createManualEvidenceSourceIntent({ candidateKey: "key", leaseId: "old", version: 5 }, snapshot, progress).intent;
  const row = { candidate_key: "key", lease_id: "old", version: "5", lease_expired: true, workflow_outcome: "pending",
    work_checkpoint: { purpose: "evaluate_manual_evidence", manualEvidence: { stage: "fetching" },
      manualEvidenceProgress: { ...progress, completed: [] }, manualEvidenceTimeBudget: { chargedMs: 100 } } };
  return { intent, row };
}
test("expired unchanged execution restores progress while preserving all recorded budgets", () => {
  const { intent, row } = fixture(), before = structuredClone(row);
  const plan = planManualEvidenceStageRecovery(intent, row);
  assert.equal(plan.restored, true); assert.deepEqual(plan.checkpoint.manualEvidenceProgress.fetchBudget, row.work_checkpoint.manualEvidenceProgress.fetchBudget);
  assert.deepEqual(plan.checkpoint.manualEvidenceTimeBudget, row.work_checkpoint.manualEvidenceTimeBudget);
  assert.equal(plan.checkpoint.manualEvidenceProgress.completed.length, 1); assert.deepEqual(row, before);
});
test("active execution defers; replaced, edited, deleted and terminal candidates are never restored", () => {
  const { intent, row } = fixture();
  assert.equal(planManualEvidenceStageRecovery(intent, { ...row, lease_expired: false }).disposition, "deferred");
  for (const changed of [null, { ...row, version: 6 }, { ...row, lease_id: "new" }, { ...row, workflow_outcome: "published" }, { ...row, workflow_outcome: "archived" }]) {
    assert.equal(planManualEvidenceStageRecovery(intent, changed).disposition, "obsolete");
  }
});
test("request, budget or completion conflicts cannot regress current progress", () => {
  for (const change of [{ requestKey: "e".repeat(64) }, { fetchBudget: { version: 1, attempts: [] } },
    { completed: [{ url: "https://one.test/", sourceUrl: "https://different.test/" }] }]) {
    const { intent, row } = fixture(); Object.assign(row.work_checkpoint.manualEvidenceProgress, change);
    assert.equal(planManualEvidenceStageRecovery(intent, row).disposition, "obsolete");
  }
  const { intent, row } = fixture(); row.work_checkpoint.manualEvidenceRecoveredIntentId = intent.id;
  assert.equal(planManualEvidenceStageRecovery(intent, row).disposition, "replayed");
});
