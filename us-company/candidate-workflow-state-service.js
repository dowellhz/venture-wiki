"use strict";

const {
  findCandidateEntityIdentityConflict,
  markCandidateEntityReviewRequired
} = require("./candidate-entity-identity-service.js");

function resolveCandidateDecision(candidate = {}) {
  return collectCandidateDecisions(candidate).sort(compareDecisionRecency)[0] || null;
}

function normalizeCandidateDecisionState(candidate = {}) {
  const decisions = collectCandidateDecisions(candidate).sort(compareDecisionRecency).slice(0, 20);
  const next = { ...candidate, decisions };
  if (decisions[0]) next.automationDecision = decisions[0];
  else delete next.automationDecision;
  return next;
}

function reconcileCandidateWorkflowState(candidate = {}) {
  const next = normalizeCandidateDecisionState(candidate);
  const entityConflict = findCandidateEntityIdentityConflict(next);
  if (entityConflict) return markCandidateEntityReviewRequired(next, { conflict: entityConflict });
  if (next.status === "entity_review_required" && next.entityReviewStatus === "required") return next;
  if (/^archived/i.test(String(next.status || ""))) return next;
  if (next.publishedEntryId || next.publishedUsCompanyId) {
    return { ...next, status: "published_new", ingestStatus: next.ingestStatus || "completed" };
  }
  if (next.linkedEntryId && next.matchStatus === "linked_existing") {
    return { ...next, status: "linked_existing", matchStatus: "linked_existing" };
  }
  const decision = resolveCandidateDecision(next);
  if (decision?.action !== "auto_publish_ready" || decision.passed === false) return next;
  if (statusRank(next.status) >= statusRank("auto_publish_ready")) return next;
  const decisionConfidence = Number(decision.confidence || 0);
  const candidateConfidence = Number(next.confidence || 0);
  return {
    ...next,
    status: "auto_publish_ready",
    confidence: Math.max(candidateConfidence, decisionConfidence) || next.confidence
  };
}

function linkCandidateToExistingCompany(candidate = {}, match = {}, options = {}) {
  const linkedAt = options.now || new Date().toISOString();
  return reconcileCandidateWorkflowState({
    ...candidate,
    status: "linked_existing",
    matchStatus: "linked_existing",
    linkedEntryId: match.entryId || candidate.linkedEntryId || "",
    linkedEntryTitle: match.entryTitle || candidate.linkedEntryTitle || "",
    matchConfidence: Number(match.score || candidate.matchConfidence || 1),
    matchBasis: options.matchBasis || match.matchBasis || "exact_source_url",
    matchedSourceUrls: Array.isArray(match.matchedSourceUrls) ? match.matchedSourceUrls : [],
    linkedAt,
    enrichmentStatus: options.skipEnrichment ? "skipped_existing_source" : candidate.enrichmentStatus,
    enrichmentError: options.skipEnrichment ? "" : candidate.enrichmentError,
    updatedAt: linkedAt
  });
}

function collectCandidateDecisions(candidate = {}) {
  const values = [
    candidate.automationDecision,
    candidate.decision,
    ...(Array.isArray(candidate.decisions) ? candidate.decisions : [])
  ].filter(isCandidateDecision);
  const seen = new Set();
  return values.filter((decision) => {
    const key = decisionKey(decision);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isCandidateDecision(value) {
  return Boolean(value
    && typeof value === "object"
    && !Array.isArray(value)
    && (String(value.action || "").trim() || Array.isArray(value.missing) || typeof value.passed === "boolean"));
}

function compareDecisionRecency(left = {}, right = {}) {
  const leftTime = Date.parse(left.evaluatedAt || "");
  const rightTime = Date.parse(right.evaluatedAt || "");
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) return rightTime - leftTime;
  if (Number.isFinite(leftTime)) return -1;
  if (Number.isFinite(rightTime)) return 1;
  return 0;
}

function decisionKey(decision = {}) {
  return [
    decision.evaluatedAt || "",
    decision.action || "",
    decision.passed === false ? "0" : decision.passed === true ? "1" : "",
    Array.isArray(decision.missing) ? decision.missing.join("|") : ""
  ].join("::");
}

function statusRank(status = "") {
  const value = String(status || "").trim().toLowerCase();
  if (/published|linked|archived/.test(value)) return 100;
  if (value === "entity_review_required") return 95;
  if (value === "auto_publish_ready") return 90;
  if (value === "enriched") return 80;
  if (value === "failed" || value === "low_confidence") return 70;
  if (value === "evidence_pending") return 65;
  if (value === "enrichment_pending") return 60;
  if (value === "discovered") return 40;
  if (value === "discovered_weak") return 30;
  return 10;
}

module.exports = {
  linkCandidateToExistingCompany,
  normalizeCandidateDecisionState,
  reconcileCandidateWorkflowState,
  resolveCandidateDecision,
  statusRank
};
