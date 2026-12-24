"use strict";

const EVIDENCE_REQUIRED_STATUSES = new Set([
  "supported",
  "conflicting",
  "authoritative_conflict"
]);
const PERSON_CLAIM_STATUSES = new Set([
  ...EVIDENCE_REQUIRED_STATUSES,
  "public_evidence_insufficient",
  "relationship_unresolved",
  "inference",
  "unsupported_negative"
]);

function normalizePersonClaimAudit(value = {}, input = {}) {
  const sources = input.sources || input.currentBrief?.sections?.sources || [];
  const allowedUrls = new Set(
    sources.map((source) => clean(source?.url)).filter(Boolean)
  );
  const claims = (Array.isArray(value.claims) ? value.claims : [])
    .map((claim) => normalizeClaim(claim, allowedUrls))
    .filter((claim) => claim.personName && claim.text);
  return {
    available: value.available !== false,
    claims
  };
}

function normalizeClaim(claim = {}, allowedUrls = new Set()) {
  const requestedStatus = PERSON_CLAIM_STATUSES.has(claim.status)
    ? claim.status
    : "public_evidence_insufficient";
  const sourceUrls = unique(claim.sourceUrls).filter((url) => allowedUrls.has(url));
  const requiresMissingEvidence = (
    EVIDENCE_REQUIRED_STATUSES.has(requestedStatus)
    && sourceUrls.length === 0
  );
  return {
    personName: clean(claim.personName),
    claimType: clean(claim.claimType),
    text: clean(claim.text),
    status: requiresMissingEvidence ? "public_evidence_insufficient" : requestedStatus,
    sourceUrls,
    blocking: requiresMissingEvidence ? false : Boolean(claim.blocking),
    repairInstruction: clean(claim.repairInstruction),
    ...(requiresMissingEvidence ? {
      statusAdjustedFrom: requestedStatus,
      statusAdjustmentReason: "source_required_for_status"
    } : {})
  };
}

function unique(value) {
  return [...new Set((Array.isArray(value) ? value : []).map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  EVIDENCE_REQUIRED_STATUSES,
  normalizePersonClaimAudit
};
