"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  isRecordedRetainedDraftRetry,
  isRetainedDraftRetryDue
} = require("../radar-company/financing-retained-draft-retry-policy.js");

test("retained draft retry policy recognizes a persisted recovery independently of legacy workflow stage", () => {
  assert.equal(isRecordedRetainedDraftRetry({
    autoIngestDraftId: "draft_1",
    workflow: { stage: "ready_for_ingest", nextAction: "retry_ingest" },
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      status: "retry-scheduled"
    }
  }), true);
  assert.equal(isRecordedRetainedDraftRetry({
    autoIngestDraftId: "draft_1",
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      status: "retry-exhausted"
    }
  }), false);
});

test("retained draft retry policy runs only after the persisted retry time", () => {
  const candidate = { autoIngestNextRetryAt: "2026-08-15T12:05:00.000Z" };
  assert.equal(isRetainedDraftRetryDue(candidate, "2026-08-15T12:04:59.999Z"), false);
  assert.equal(isRetainedDraftRetryDue(candidate, "2026-08-15T12:05:00.000Z"), true);
});
