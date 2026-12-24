"use strict";

const {
  test,
  assert,
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  createFixture,
  failedCandidate,
  financingDraft
} = require("./helpers/financing-retained-draft-recovery-fixtures.js");

test("retained draft recovery treats a current-policy terminal retry as final after draft content changes", async () => {
  const draft = financingDraft();
  const candidate = {
    ...failedCandidate(),
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "retry-exhausted",
    workflow: {
      stage: "terminal_failed",
      outcome: "failed",
      blockingCode: "retry_exhausted"
    },
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: "stale-fingerprint-after-structured-draft-update",
      status: "retry-exhausted",
      draftId: draft.id,
      fatalCategories: ["company_section_semantic_mismatch"],
      stageAttempts: { gate_reaudit: 2 },
      stageLimits: { gate_reaudit: 2 }
    }
  };
  let retries = 0;
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: false },
    scheduleRetry: async () => {
      retries += 1;
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
  assert.equal(retries, 0);
  assert.equal(fixture.audits.length, 0);
});
