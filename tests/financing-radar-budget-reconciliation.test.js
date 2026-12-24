"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRadarAutoIngestReconciler } = require("../radar-company/financing-auto-ingest-reconciler.js");
const { createRadarAutoIngestFailureService } = require("../radar-company/financing-auto-ingest-failure-service.js");
const { isRetainedDraftRecoveryCandidate } = require("../radar-company/financing-retained-draft-recovery-service.js");

function fixture(readJob) {
  const candidate = { id: "candidate", autoIngestStatus: "running", autoIngestJobId: "job",
    autoIngestAttempts: 1, autoIngestDraftId: "draft" };
  const audit = { record: async () => {} };
  const markCandidateAutoIngest = async (_candidate, patch) => Object.assign(candidate, patch);
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: { readIngestJobSummaries: async () => [{ id: "job", status: "failed", error: "budget wait" }],
      readIngestJob: readJob },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest, audit,
    failureService: createRadarAutoIngestFailureService({ markCandidateAutoIngest, audit })
  });
  return { candidate, reconciler };
}

test("failed job reconciliation uses structured budget code and preserves content attempts", async () => {
  const { candidate, reconciler } = fixture(async () => ({ error: "预算历史待核对",
    result: { ok: false, code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED" } }));
  await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });
  assert.equal(candidate.autoIngestDisposition, "budget-waiting");
  assert.equal(candidate.autoIngestAttempts, 1);
  assert.equal(candidate.autoIngestJobId, "job");
  assert.equal(candidate.autoIngestDraftId, "draft");
  assert.equal(isRetainedDraftRecoveryCandidate(candidate), false);
});

test("failure detail read outage does not consume content budget or change the candidate", async () => {
  const { candidate, reconciler } = fixture(async () => { throw new Error("read unavailable"); });
  const before = structuredClone(candidate);
  await assert.rejects(reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false }), /read unavailable/);
  assert.deepEqual(candidate, before);
});
