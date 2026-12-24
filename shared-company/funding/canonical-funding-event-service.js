"use strict";

const {
  FUNDING_FIELDS,
  FUNDING_PARTICIPANT_FIELDS,
  fundingEventsEquivalent
} = require("./funding-claim-model.js");
const {
  compareFundingDates
} = require("./funding-date-normalizer.js");

function createCanonicalFundingEventService({ sourceStrengthRank = defaultSourceStrengthRank } = {}) {
  function reconcile(claims = []) {
    const grouped = groupClaimsByEvent(claims);
    const events = Array.from(grouped.entries()).map(([eventKey, eventClaims]) => {
      const event = {
        id: eventKey,
        type: firstMetadataValue(eventClaims, "eventType") || "financing_round",
        claimIds: eventClaims.map((claim) => claim.id),
        sourceRefs: dedupeSourceRefs(eventClaims.flatMap((claim) => claim.sourceRefs || []))
      };
      for (const fieldKey of FUNDING_FIELDS) {
        const selected = selectFieldClaim(
          eventClaims.filter((claim) => claim.fieldKey === fieldKey),
          sourceStrengthRank
        );
        if (!selected) continue;
        event[fieldKey] = cloneValue(selected.value);
        event.fieldEvidence ||= {};
        event.fieldEvidence[fieldKey] = buildFieldEvidence(selected);
        if (fieldKey === "date") {
          event.datePrecision = selected.metadata?.datePrecision || "";
          event.dateQualifier = selected.metadata?.dateQualifier || "";
        }
        if (fieldKey === "amount") {
          event.amountCurrency = selected.metadata?.amountCurrency || "";
          event.amountCurrencyStatus = selected.metadata?.amountCurrencyStatus || "";
          event.amountNormalizedValue = selected.metadata?.amountNormalizedValue || "";
        }
      }
      applyParticipantCompatibility(event);
      isolateParticipantRoleConflicts(event);
      event.reviewStatus = resolveEventReviewStatus(event);
      return event;
    }).filter(hasFundingFacts);
    return mergeEquivalentCanonicalEvents(events).sort(compareCanonicalEvents);
  }
  return { reconcile };
}

function groupClaimsByEvent(claims = []) {
  const grouped = new Map();
  for (const claim of Array.isArray(claims) ? claims : []) {
    if (!claim || claim.status === "rejected") continue;
    const key = String(claim.metadata?.fundingEventKey || "").trim();
    if (!key) continue;
    grouped.set(key, [...(grouped.get(key) || []), claim]);
  }
  return grouped;
}

function selectFieldClaim(claims = [], sourceStrengthRank = defaultSourceStrengthRank) {
  return claims.slice().sort((left, right) => (
    claimAuthority(right, sourceStrengthRank) - claimAuthority(left, sourceStrengthRank)
      || String(left.id || "").localeCompare(String(right.id || ""))
  ))[0] || null;
}

function claimAuthority(claim = {}, sourceStrengthRank) {
  const refs = Array.isArray(claim.sourceRefs) ? claim.sourceRefs : [];
  const sourceRank = refs.reduce((best, ref) => (
    Math.max(best, sourceStrengthRank(ref.sourceTrust || ref.sourceType))
  ), 0);
  const statusRank = claim.status === "accepted" ? 100 : claim.status === "conflicted" ? 20 : 0;
  const originRank = claim.metadata?.sourceOrigin === "structured_funding_event" ? 50 : 0;
  return statusRank + originRank + sourceRank + Number(claim.confidence || 0) * 10;
}

function defaultSourceStrengthRank(value = "") {
  const text = String(value || "").toLowerCase();
  if (/official|company|regulatory|filing/.test(text)) return 30;
  if (/major_media|press_release|news/.test(text)) return 20;
  if (text) return 10;
  return 0;
}

function dedupeSourceRefs(refs = []) {
  const seen = new Set();
  return refs.filter((ref) => {
    const key = [ref.evidenceId, ref.sourceId, ref.url, ref.quote].join("|");
    if (!key.replace(/\|/g, "") || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function firstMetadataValue(claims, key) {
  return claims.map((claim) => claim.metadata?.[key]).find(Boolean) || "";
}

function hasFundingFacts(event) {
  return FUNDING_FIELDS.some((key) => (
    Array.isArray(event[key]) ? event[key].length : String(event[key] || "").trim()
  ));
}

function applyParticipantCompatibility(event) {
  const equity = Array.isArray(event.equityInvestors) ? event.equityInvestors : [];
  const legacy = Array.isArray(event.investors) ? event.investors : [];
  if (!equity.length && legacy.length) {
    event.equityInvestors = legacy.map((participant) => ({
      ...participant,
      financingRole: participant.financingRole || "equity_investor"
    }));
    event.fieldEvidence ||= {};
    if (!event.fieldEvidence.equityInvestors && event.fieldEvidence.investors) {
      event.fieldEvidence.equityInvestors = { ...event.fieldEvidence.investors };
    }
  }
  event.investors = Array.isArray(event.equityInvestors) ? cloneValue(event.equityInvestors) : [];
}

function resolveEventReviewStatus(event = {}) {
  const evidence = Object.values(event.fieldEvidence || {});
  if (evidence.some((item) => item.status === "conflicted")) return "conflict";
  const eligible = evidence.filter((item) => item.projectionEligible);
  if (!eligible.length) return "pending";
  return eligible.length === evidence.length ? "verified" : "partial";
}

function mergeEquivalentCanonicalEvents(events = []) {
  const merged = [];
  for (const event of events) {
    const index = merged.findIndex((existing) => canonicalEventsMergeable(existing, event));
    if (index < 0) {
      merged.push(event);
      continue;
    }
    merged[index] = mergeCanonicalEvents(merged[index], event);
  }
  return merged;
}

function canonicalEventsMergeable(left, right) {
  const leftQualifier = String(left.transactionQualifier || "").trim().toLowerCase();
  const rightQualifier = String(right.transactionQualifier || "").trim().toLowerCase();
  if (leftQualifier && rightQualifier && leftQualifier !== rightQualifier) return false;
  return fundingEventsEquivalent(left, right);
}

function mergeCanonicalEvents(left, right) {
  const next = {
    ...left,
    claimIds: Array.from(new Set([...(left.claimIds || []), ...(right.claimIds || [])])),
    sourceRefs: dedupeSourceRefs([...(left.sourceRefs || []), ...(right.sourceRefs || [])]),
    fieldEvidence: { ...(left.fieldEvidence || {}) }
  };
  for (const fieldKey of FUNDING_FIELDS) {
    const selected = selectCanonicalField(left, right, fieldKey);
    if (!selected) continue;
    next[fieldKey] = cloneValue(selected.event[fieldKey]);
    next.fieldEvidence[fieldKey] = { ...selected.evidence };
    if (fieldKey === "date") {
      next.datePrecision = selected.event.datePrecision || "";
      next.dateQualifier = selected.event.dateQualifier || "";
    }
    if (fieldKey === "amount") {
      next.amountCurrency = selected.event.amountCurrency || "";
      next.amountCurrencyStatus = selected.event.amountCurrencyStatus || "";
      next.amountNormalizedValue = selected.event.amountNormalizedValue || "";
    }
  }
  applyParticipantCompatibility(next);
  isolateParticipantRoleConflicts(next);
  next.reviewStatus = resolveEventReviewStatus(next);
  return next;
}

function isolateParticipantRoleConflicts(event = {}) {
  const rolesByName = new Map();
  for (const fieldKey of FUNDING_PARTICIPANT_FIELDS) {
    for (const participant of Array.isArray(event[fieldKey]) ? event[fieldKey] : []) {
      const name = String(participant?.normalizedName || participant?.name || "").trim().toLowerCase();
      if (!name) continue;
      rolesByName.set(name, new Set([...(rolesByName.get(name) || []), fieldKey]));
    }
  }
  const conflicts = new Set(Array.from(rolesByName.entries())
    .filter(([, roles]) => roles.size > 1)
    .map(([name]) => name));
  if (!conflicts.size) return;
  for (const fieldKey of FUNDING_PARTICIPANT_FIELDS) {
    if (!(event[fieldKey] || []).some((participant) => conflicts.has(
      String(participant?.normalizedName || participant?.name || "").trim().toLowerCase()
    ))) continue;
    event[fieldKey] = event[fieldKey].map((participant) => conflicts.has(
      String(participant?.normalizedName || participant?.name || "").trim().toLowerCase()
    ) ? { ...participant, status: "conflicted" } : participant);
    event.fieldEvidence ||= {};
    event.fieldEvidence[fieldKey] = {
      ...(event.fieldEvidence[fieldKey] || {}),
      status: "conflicted",
      projectionEligible: false,
      conflictReason: "participant_role_conflict"
    };
  }
  event.investors = cloneValue(event.equityInvestors || []);
}

function selectCanonicalField(left, right, fieldKey) {
  const candidates = [left, right]
    .filter((event) => hasFieldValue(event[fieldKey]))
    .map((event) => ({ event, evidence: event.fieldEvidence?.[fieldKey] || {} }))
    .sort((a, b) => canonicalEvidenceScore(b.evidence) - canonicalEvidenceScore(a.evidence)
      || fieldValueRichness(b.event[fieldKey]) - fieldValueRichness(a.event[fieldKey]));
  return candidates[0] || null;
}

function canonicalEvidenceScore(evidence = {}) {
  const status = evidence.status === "accepted" ? 100 : evidence.status === "conflicted" ? 20 : 0;
  const sourced = Array.isArray(evidence.sourceRefs) && evidence.sourceRefs.length ? 20 : 0;
  return status + sourced + Number(evidence.confidence || 0) * 10;
}

function hasFieldValue(value) {
  return Array.isArray(value) ? value.length > 0 : Boolean(String(value || "").trim());
}

function fieldValueRichness(value) {
  if (Array.isArray(value)) return value.length * 100 + JSON.stringify(value).length;
  return String(value || "").length;
}

function compareCanonicalEvents(left, right) {
  const date = compareFundingDates(left.date, right.date);
  return date || String(left.round || "").localeCompare(String(right.round || ""));
}

function buildFieldEvidence(claim = {}) {
  const sourceRefs = (Array.isArray(claim.sourceRefs) ? claim.sourceRefs : []).filter(hasEvidenceRef);
  return {
    claimId: claim.id || "",
    status: claim.status || "pending",
    confidence: Number(claim.confidence || 0),
    sourceOrigin: claim.metadata?.sourceOrigin || "",
    sourceRefs,
    projectionEligible: claim.status === "accepted"
  };
}

function hasEvidenceRef(ref = {}) {
  return [ref.evidenceId, ref.sourceId, ref.title, ref.url, ref.quote]
    .some((value) => String(value || "").trim());
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map((item) => typeof item === "object" ? { ...item } : item);
  return value && typeof value === "object" ? { ...value } : value;
}

module.exports = {
  createCanonicalFundingEventService,
  isolateParticipantRoleConflicts
};
