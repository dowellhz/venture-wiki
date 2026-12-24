"use strict";

const { evaluateCompanyPublishGate } = require("../company/public.js");

const RECOVERABLE_FINANCING_DRAFT_CATEGORIES = new Set([
  "source_without_body",
  "no_evidence_placeholder_source",
  "company_intro_source_dump",
  "company_field_evidence_missing",
  "company_definition_entity_mismatch",
  "company_generation_incomplete",
  "radar_company_summary_not_definition",
  "company_section_semantic_mismatch",
  "financing_radar_financing_missing",
  "financing_current_round_stale",
  "financing_round_regression",
  "thin_company_intro",
  "company_intro_basic_info_thin",
  "company_intro_missing_products",
  "company_intro_missing_team",
  "company_summary_not_definition",
  "company_one_line_not_definition"
]);

const MANUAL_FINANCING_DRAFT_CATEGORIES = new Set([
  "company_identity_mismatch",
  "company_source_entity_mismatch",
  "company_evidence_conflict",
  "company_leadership_mismatch"
]);

function isAutomaticallyRecoverableFinancingGate(gate = {}) {
  const fatalCategories = uniqueCategories(gate.fatalCategories);
  if (fatalCategories.some((category) => MANUAL_FINANCING_DRAFT_CATEGORIES.has(category))) return false;
  if (fatalCategories.length) {
    return fatalCategories.every((category) => RECOVERABLE_FINANCING_DRAFT_CATEGORIES.has(category));
  }
  if (!gate.radarScoreBlocked && !gate.radarQualityBlocked && !gate.reviewBlocked) return false;
  return uniqueCategories(gate.categories)
    .some((category) => RECOVERABLE_FINANCING_DRAFT_CATEGORIES.has(category));
}

function isSafeForAutomaticFinancingDraftReview(gate = {}, recordedReview = null) {
  const categories = uniqueCategories([
    ...(Array.isArray(gate.categories) ? gate.categories : []),
    ...(Array.isArray(gate.fatalCategories) ? gate.fatalCategories : [])
  ]);
  if (categories.some((category) => MANUAL_FINANCING_DRAFT_CATEGORIES.has(category))) return false;
  if (gate.blocked === false) return true;
  if (isAutomaticallyRecoverableFinancingGate(gate)) return true;
  if (categories.length || !recordedReview) return false;
  return isAutomaticallyRecoverableFinancingGate({
    fatalCategories: Array.isArray(recordedReview.fatalCategories) ? recordedReview.fatalCategories : []
  });
}

function evaluateFinancingDraftGate(draft = {}) {
  const quality = draft.quality && typeof draft.quality === "object" ? draft.quality : {};
  return evaluateCompanyPublishGate({
    draft,
    quality,
    autoApproved: true,
    qualityProfile: draft.qualityProfile || "financing_radar"
  });
}

function evaluateRetainedDraftReviewDecision(candidate = {}, draft = {}, workflowCandidate = false) {
  const gate = evaluateFinancingDraftGate(draft);
  const requiresRecoverySafetyCheck = workflowCandidate || candidate.autoIngestDisposition === "final";
  return {
    gate,
    allowed: !requiresRecoverySafetyCheck
      || isSafeForAutomaticFinancingDraftReview(gate, candidate.autoIngestReviewRecovery)
  };
}

function requiresFinancingDraftRepair(gate = {}, recordedReview = null) {
  return Boolean(gate.blocked) || recordedReview?.status === "retry-scheduled";
}

function uniqueCategories(value) {
  return Array.from(new Set((Array.isArray(value) ? value : []).map(String).filter(Boolean)));
}

module.exports = {
  MANUAL_FINANCING_DRAFT_CATEGORIES,
  RECOVERABLE_FINANCING_DRAFT_CATEGORIES,
  evaluateFinancingDraftGate,
  evaluateRetainedDraftReviewDecision,
  isAutomaticallyRecoverableFinancingGate,
  isSafeForAutomaticFinancingDraftReview,
  requiresFinancingDraftRepair
};
