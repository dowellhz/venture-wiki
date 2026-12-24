"use strict";

const FINANCING_REVIEW_RECOVERY_POLICY_VERSION = "financing-structured-candidate-v4";

function isRecordedRetainedDraftRetry(candidate = {}) {
  const recovery = candidate.autoIngestReviewRecovery;
  const retainedDraftReference = candidate.autoIngestDraftId || recovery?.draftId;
  return recovery?.policyVersion === FINANCING_REVIEW_RECOVERY_POLICY_VERSION
    && recovery.status === "retry-scheduled"
    && Boolean(String(retainedDraftReference || "").trim());
}

function isRetainedDraftRetryDue(candidate = {}, currentTime = new Date().toISOString()) {
  const nextRetryAt = Date.parse(
    candidate.autoIngestNextRetryAt
      || candidate.workflow?.nextActionAt
      || candidate.autoIngestReviewRecovery?.nextRetryAt
      || ""
  );
  if (!Number.isFinite(nextRetryAt)) return true;
  const currentTimeMs = Date.parse(currentTime);
  return !Number.isFinite(currentTimeMs) || nextRetryAt <= currentTimeMs;
}

module.exports = {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  isRecordedRetainedDraftRetry,
  isRetainedDraftRetryDue
};
