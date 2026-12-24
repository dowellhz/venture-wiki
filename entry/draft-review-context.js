"use strict";

const ACTIONABLE_REVIEW_STATUSES = new Set([
  "approval_blocked", "awaiting_review", "manual_review", "needs_review", "pending_review"
]);
const FINDING_PRIORITY = { critical: 0, fatal: 0, error: 1, high: 1, warn: 2, warning: 2, medium: 2, info: 3, low: 3 };
const EXPLICIT_MANUAL_REVIEW_CATEGORIES = new Set([
  "entity_identity_unresolved",
  "entity_review_required",
  "prospectus_company_identity_unresolved",
  "irreversible_operation_review"
]);
const HIGH_RISK_CONFLICT_CATEGORIES = new Set([
  "company_evidence_conflict",
  "fact_conflict",
  "participant_role_conflict"
]);

function compactDraftReviewContext(draft = {}) {
  const quality = draft.quality && typeof draft.quality === "object" ? draft.quality : {};
  const status = String(quality.status || "").trim().toLowerCase();
  const findings = (Array.isArray(quality.findings) ? quality.findings : [])
    .filter(Boolean)
    .map(normalizeFinding)
    .filter((finding) => finding.title || finding.message)
    .sort(compareFindings)
    .slice(0, 3);
  if (!status && !findings.length) return null;
  return {
    status,
    score: Number.isFinite(Number(quality.score)) ? Number(quality.score) : 0,
    findings
  };
}

function draftRequiresHumanReview(draft = {}) {
  const reviewStatus = String(draft.reviewStatus || "").trim().toLowerCase();
  if (ACTIONABLE_REVIEW_STATUSES.has(reviewStatus)) return true;
  return (Array.isArray(draft.quality?.findings) ? draft.quality.findings : [])
    .some(findingRequiresHumanReview);
}

function draftReviewReasons(draft = {}) {
  const manualFindings = (Array.isArray(draft.quality?.findings) ? draft.quality.findings : [])
    .filter(Boolean)
    .map(normalizeFinding)
    .filter(findingRequiresHumanReview)
    .sort(compareFindings)
    .slice(0, 3);
  const reasons = manualFindings.map((finding) => finding.message || finding.title).filter(Boolean);
  if (reasons.length) return reasons;
  if (String(draft.reviewStatus || "").trim()) return [`审核状态：${String(draft.reviewStatus).trim()}`];
  return [];
}

function findingRequiresHumanReview(finding = {}) {
  if (finding.requiresHumanReview === true) return true;
  const owner = String(finding.owner || finding.resolutionOwner || "").trim().toLowerCase();
  if (owner === "human" || owner === "manual") return true;
  const disposition = String(finding.disposition || finding.resolution || "").trim().toLowerCase();
  if (ACTIONABLE_REVIEW_STATUSES.has(disposition)) return true;
  const category = String(finding.category || "").trim().toLowerCase();
  if (EXPLICIT_MANUAL_REVIEW_CATEGORIES.has(category)) return true;
  if (!HIGH_RISK_CONFLICT_CATEGORIES.has(category)) return false;
  const severity = String(finding.severity || "").trim().toLowerCase();
  return ["critical", "fatal", "error", "high"].includes(severity);
}

function normalizeFinding(finding = {}) {
  return {
    severity: String(finding.severity || "").trim().toLowerCase(),
    category: String(finding.category || "").trim(),
    title: String(finding.title || finding.category || "").trim(),
    message: String(finding.message || "").trim(),
    ...(finding.requiresHumanReview === true ? { requiresHumanReview: true } : {}),
    ...(finding.owner || finding.resolutionOwner
      ? { owner: String(finding.owner || finding.resolutionOwner || "").trim() }
      : {}),
    ...(finding.disposition || finding.resolution
      ? { disposition: String(finding.disposition || finding.resolution || "").trim() }
      : {})
  };
}

function compareFindings(left, right) {
  return (FINDING_PRIORITY[left.severity] ?? 9) - (FINDING_PRIORITY[right.severity] ?? 9);
}

module.exports = {
  compactDraftReviewContext,
  draftRequiresHumanReview,
  draftReviewReasons,
  findingRequiresHumanReview
};
