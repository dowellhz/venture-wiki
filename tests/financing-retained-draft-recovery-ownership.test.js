"use strict";

const {
  test,
  assert,
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  createFinancingRetainedDraftRecoveryService,
  recoveryFingerprint,
  completedJob,
  failedCandidate,
  financingDraft
} = require("./helpers/financing-retained-draft-recovery-fixtures.js");

test("retained draft recovery refreshes candidate ownership after scheduling a retry", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 41,
      status: "blocked",
      findings: [{ severity: "error", category: "company_one_line_not_definition" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    workflowWork: { leaseId: "", version: 1, status: "completed" },
    autoIngestDraftId: draft.id,
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "repair-running",
      draftId: draft.id,
      repairPlan: {
        version: 1,
        stage: "gate_reaudit",
        nextAction: "gate_reaudit",
        requiresBodyRepair: false,
        blockers: [{ code: "company_one_line_not_definition", repairAction: "gate_reaudit" }]
      },
      stageAttempts: { gate_reaudit: 1 },
      stageLimits: { gate_reaudit: 2 }
    }
  };
  const currentCandidate = { ...candidate };
  const marks = [];
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async () => completedJob({ draftId: draft.id }),
      readIngestJobSummaries: async () => []
    },
    readDraftById: async () => draft,
    readLatestCompanyDraftByTitle: async () => null,
    readReconciledState: async () => ({ financingRadar: { candidates: [currentCandidate] } }),
    approveRetainedDraft: async () => ({ ok: true, entryId: "must_not_approve_before_retry" }),
    findExistingEntry: () => null,
    scheduleCandidateAutoIngestRetry: async () => {
      Object.assign(currentCandidate, {
        autoIngestStatus: "retrying",
        workflowWork: { leaseId: "", version: 2, status: "completed" }
      });
      return { status: "retrying", attempts: 1, maxAttempts: 2 };
    },
    markCandidateAutoIngest: async (target, patch) => {
      assert.equal(target.workflowWork?.version, 2);
      marks.push({ target, patch });
    },
    audit: { record: async () => {} },
    now: () => "2026-07-22T09:00:00.000Z"
  });

  const result = await service.recoverRetainedDrafts({
    entries: [],
    financingRadar: { candidates: [candidate] }
  }, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(marks.length, 1);
  assert.equal(marks[0].patch.autoIngestReviewRecovery.status, "retry-scheduled");
});
