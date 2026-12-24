"use strict";

const {
  test,
  assert,
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  recoveryFingerprint,
  createFixture,
  failedCandidate,
  financingDraft
} = require("./helpers/financing-retained-draft-recovery-fixtures.js");

test("retained draft recovery executes the persisted body repair plan when its retry becomes due", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 67,
      status: "review",
      findings: [{ severity: "warn", category: "company_intro_missing_products" }]
    }
  };
  const repairPlan = {
    version: 1,
    stage: "body_repair",
    nextAction: "body_repair",
    requiresBodyRepair: true,
    blockers: [{
      code: "financing_round_regression",
      severity: "high",
      fieldPath: "financing.currentRound",
      evidenceRefs: ["source_1"],
      reason: "融资轮次回退",
      repairAction: "body_repair"
    }]
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "retrying",
    autoIngestDisposition: "retryable",
    autoIngestDraftId: draft.id,
    autoIngestNextRetryAt: "2026-07-22T08:59:00.000Z",
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "retry-scheduled",
      draftId: draft.id,
      repairPlan,
      stageAttempts: { body_repair: 0, gate_reaudit: 1 },
      stageLimits: { body_repair: 2, gate_reaudit: 2 }
    }
  };
  const repairCalls = [];
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async (draftId, options) => {
      repairCalls.push({ draftId, plan: options.retainedDraftRepairPlan });
      return { ok: true, changed: true };
    },
    approval: { ok: true, entryId: "entry_recovered", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {
    retainedDraftRepairMaxAttempts: 2
  });

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.deepEqual(repairCalls, [{ draftId: draft.id, plan: repairPlan }]);
  assert.deepEqual(fixture.approvalCalls, [draft.id]);
  assert.equal(fixture.marks[0].patch.autoIngestReviewRecovery.stageAttempts.body_repair, 1);
  assert.equal(fixture.marks[1].patch.autoIngestReviewRecovery.stageAttempts.gate_reaudit, 2);
  assert.equal(completed.length, 1);
});
