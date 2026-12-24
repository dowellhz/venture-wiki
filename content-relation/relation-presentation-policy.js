"use strict";

const TRUSTED_TIERS = new Set(["authoritative", "curated"]);

function deriveRelationPresentation(relation = {}, definition = null, direction = "outgoing") {
  const policy = String(definition?.visibilityPolicy || "independent_sources").trim();
  const decision = evaluateVisibility(relation, policy);
  return {
    relationClass: definition?.relationClass || "fact",
    queryGroup: resolveQueryGroup(definition?.queryGroup, direction),
    visibilityPolicy: policy,
    displayEligible: decision.eligible,
    displayReason: decision.reason,
    sourceSubtype: String(relation.data?.sourceSubtype || definition?.sourceSubtype || "").trim()
  };
}

function evaluateVisibility(relation = {}, policy = "independent_sources") {
  const evidence = activeEvidence(relation.evidence);
  if (policy === "domain_record") {
    return decision(
      evidence.some((item) => item.evidenceType === "domain_record"),
      "eligible_domain_record",
      "missing_domain_record"
    );
  }
  if (policy === "single_quote") {
    return decision(
      evidence.some(hasVerifiableQuote),
      "eligible_single_quote",
      "missing_verified_quote"
    );
  }
  if (policy === "content_audit") {
    const sides = new Set(evidence
      .filter(hasVerifiableQuote)
      .map((item) => String(item.data?.side || "").trim())
      .filter(Boolean));
    const entryIds = new Set(evidence
      .filter(hasVerifiableQuote)
      .map((item) => String(item.entryId || "").trim())
      .filter(Boolean));
    return decision(
      sides.has("source") && sides.has("target") && entryIds.size >= 2,
      "eligible_content_audit",
      "missing_dual_content_evidence"
    );
  }
  if (policy === "authoritative_or_independent") {
    if (TRUSTED_TIERS.has(String(relation.trustTier || "").trim()) && evidence.length > 0) {
      return { eligible: true, reason: "eligible_trusted_record" };
    }
    return independentEvidenceDecision(relation, evidence);
  }
  return independentEvidenceDecision(relation, evidence);
}

function independentEvidenceDecision(relation = {}, evidence = activeEvidence(relation.evidence)) {
  const coverage = relation.sourceCoverage && typeof relation.sourceCoverage === "object"
    ? relation.sourceCoverage
    : {};
  const independentCount = Math.max(
    Number(coverage.sourceCount || 0),
    Number(coverage.entryCount || 0),
    Number(coverage.urlCount || 0),
    Number(coverage.ownerCount || 0),
    uniqueEvidenceAnchors(evidence)
  );
  return decision(
    independentCount >= 2,
    "eligible_independent_evidence",
    "insufficient_independent_evidence"
  );
}

function activeEvidence(items = []) {
  return (Array.isArray(items) ? items : []).filter((item) => (
    String(item?.lifecycleStatus || "active").trim() === "active"
  ));
}

function hasVerifiableQuote(evidence = {}) {
  const quote = String(evidence.quote || "").trim();
  if (!quote) return false;
  return Boolean(
    String(evidence.sourceId || "").trim()
    || String(evidence.entryId || "").trim()
    || String(evidence.url || "").trim()
  );
}

function uniqueEvidenceAnchors(evidence = []) {
  return new Set(evidence.map((item) => (
    String(item.sourceId || "").trim()
    || String(item.url || "").trim()
    || String(item.entryId || "").trim()
  )).filter(Boolean)).size;
}

function resolveQueryGroup(queryGroup = "entity_fact", direction = "outgoing") {
  const group = String(queryGroup || "entity_fact").trim();
  return direction === "incoming" && group === "related_content"
    ? "incoming_content"
    : group;
}

function decision(eligible, eligibleReason, rejectedReason) {
  return {
    eligible: Boolean(eligible),
    reason: eligible ? eligibleReason : rejectedReason
  };
}

module.exports = {
  deriveRelationPresentation,
  evaluateVisibility,
  resolveQueryGroup
};
