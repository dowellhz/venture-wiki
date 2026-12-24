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

test("retained draft recovery does not spend body repair budget after gate re-audit is exhausted", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 41,
      status: "blocked",
      findings: [{ severity: "error", category: "radar_company_summary_not_definition" }]
    }
  };
  const repairPlan = {
    version: 1,
    stage: "body_repair",
    nextAction: "body_repair",
    requiresBodyRepair: true,
    blockers: [{ code: "radar_company_summary_not_definition", repairAction: "body_repair" }]
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "retrying",
    autoIngestDisposition: "retryable",
    autoIngestNextRetryAt: "2026-07-22T10:00:00.000Z",
    autoIngestDraftId: draft.id,
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "retry-scheduled",
      draftId: draft.id,
      repairPlan,
      stageAttempts: { body_repair: 1, gate_reaudit: 2 },
      stageLimits: { body_repair: 2, gate_reaudit: 2 },
      fatalCategories: ["radar_company_summary_not_definition"]
    }
  };
  const retries = [];
  let autoFixes = 0;
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async () => {
      autoFixes += 1;
      return { ok: true };
    },
    approval: { ok: true, entryId: "must_not_publish" },
    scheduleRetry: async (...args) => {
      retries.push(args);
      return { status: "failed", attempts: 2, maxAttempts: 2 };
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(autoFixes, 0);
  assert.equal(fixture.approvalCalls.length, 0);
  assert.equal(retries.length, 1);
  assert.equal(retries[0][3].repairStage, "gate_reaudit");
  assert.equal(retries[0][3].attemptRecorded, true);
  assert.match(retries[0][1], /门禁复审预算已耗尽/);
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.status, "retry-exhausted");
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.repairPlan.stage, "body_repair");
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.stageAttempts.body_repair, 1);
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.stageAttempts.gate_reaudit, 2);
});
