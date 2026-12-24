"use strict";

const { createHash } = require("node:crypto");

const {
  evaluateFinancingDraftGate,
  isAutomaticallyRecoverableFinancingGate
} = require("./financing-draft-recovery-policy.js");
const {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  isRecordedRetainedDraftRetry,
  isRetainedDraftRetryDue
} = require("./financing-retained-draft-retry-policy.js");
const {
  RADAR_CANDIDATE_STAGES,
  normalizeRadarCandidateWorkflow
} = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  createFinancingRetainedDraftRecoveryExecutor
} = require("./financing-retained-draft-recovery-executor.js");

function createFinancingRetainedDraftRecoveryService(deps = {}) {
  return createFinancingRetainedDraftRecoveryExecutor({
    ...deps,
    defaultVerifyRetainedDraftProvenance,
    isAutomaticallyRecoverableGate,
    isRetainedDraftRecoveryCandidate,
    isWorkflowRetainedDraftRecoveryCandidate,
    recoveryFingerprint
  });
}

function isRetainedDraftRecoveryCandidate(candidate = {}) {
  if (["budget-waiting", "budget-retry", "entity-evidence-pending", "entity-evidence-blocked"].includes(candidate.autoIngestDisposition)) return false;
  if (isCurrentPolicyRetryExhausted(candidate)) return false;
  const workflow = normalizeRadarCandidateWorkflow(candidate.workflow, candidate);
  if ([RADAR_CANDIDATE_STAGES.ARCHIVED, RADAR_CANDIDATE_STAGES.MANUAL_REVIEW].includes(workflow.stage)
    || candidate.autoIngestDisposition === "manual-review") return false;
  const retainedDraftReference = candidate.autoIngestDraftId
    || candidate.autoIngestReviewRecovery?.draftId;
  if (candidate.entryId
    || candidate.autoIngestEntryId
    || candidate.autoIngestDisposition === "evidence-exhausted") return false;
  if (isRecordedRetainedDraftRetry(candidate)) return true;
  if (isWorkflowRetainedDraftRecoveryCandidate(candidate)) return true;
  const finalDispositionIsRecoverable = candidate.autoIngestFailureCategory === "quality"
    || isAutomaticallyRecoverableRecordedReview(candidate.autoIngestReviewRecovery);
  return candidate.autoIngestStatus === "failed"
    && (
      candidate.autoIngestDisposition !== "final"
      || (
        finalDispositionIsRecoverable
        && Boolean(String(retainedDraftReference || "").trim())
      )
    );
}

function isCurrentPolicyRetryExhausted(candidate = {}) {
  const recovery = candidate.autoIngestReviewRecovery;
  return recovery?.policyVersion === FINANCING_REVIEW_RECOVERY_POLICY_VERSION
    && recovery.status === "retry-exhausted";
}

function isWorkflowRetainedDraftRecoveryCandidate(candidate = {}) {
  const workflow = candidate.workflow && typeof candidate.workflow === "object"
    ? candidate.workflow
    : {};
  return workflow.stage === "draft_recoverable"
    && workflow.outcome === "blocked"
    && (!workflow.nextAction || workflow.nextAction === "repair_retained_draft");
}

function isAutomaticallyRecoverableRecordedReview(review = null) {
  return Boolean(review)
    && isAutomaticallyRecoverableGate({
      fatalCategories: Array.isArray(review.fatalCategories) ? review.fatalCategories : []
    });
}

function isAutomaticallyRecoverableDraft(draft = {}) {
  return isAutomaticallyRecoverableGate(evaluateFinancingDraftGate(draft));
}

function retainedDraftId(job = {}) {
  if (job?.status !== "completed" || job?.result?.ok !== true || job?.result?.autoApproved === true) return "";
  return String(job.result?.draftId || "").trim();
}

function isFinancingRadarDraft(draft = null) {
  return Boolean(draft)
    && draft.type === "公司"
    && String(draft.qualityProfile || "").trim() === "financing_radar";
}

function defaultVerifyRetainedDraftProvenance({ draft } = {}) {
  return Promise.resolve(isFinancingRadarDraft(draft)
    ? { ok: true, draft }
    : { ok: false, error: "financing radar provenance required" });
}

function isAutomaticallyRecoverableGate(gate = {}) {
  return isAutomaticallyRecoverableFinancingGate(gate);
}

function recoveryFingerprint(draft = {}) {
  const content = JSON.stringify({
    policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
    id: draft.id || "",
    updatedAt: draft.updatedAt || "",
    summary: draft.summary || "",
    companyIntro: draft.companyIntro || "",
    sections: draft.sections || {},
    generationState: draft.generationState || null,
    fieldEvidence: draft.fieldEvidence || []
  });
  return createHash("sha256").update(content).digest("hex");
}

module.exports = {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  createFinancingRetainedDraftRecoveryService,
  isAutomaticallyRecoverableGate,
  isAutomaticallyRecoverableDraft,
  isFinancingRadarDraft,
  isRecoveryRetryDue: isRetainedDraftRetryDue,
  isRetainedDraftRecoveryCandidate,
  recoveryFingerprint,
  retainedDraftId
};
