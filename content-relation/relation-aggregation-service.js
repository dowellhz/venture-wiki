"use strict";

const { normalizePersonRoles } = require("../person/person-role-normalizer.js");

const TRUST_TIER_RANK = Object.freeze({
  authoritative: 4,
  curated: 3,
  extracted: 2,
  derived: 1
});

function aggregateRelations(relations = []) {
  const groups = new Map();
  for (const relation of Array.isArray(relations) ? relations : []) {
    const key = relationKey(relation);
    const group = groups.get(key) || [];
    group.push(relation);
    groups.set(key, group);
  }
  return Array.from(groups.values()).map(aggregateRelationGroup);
}

function aggregateRelationGroup(assertions = []) {
  const ordered = [...assertions].sort(compareAssertions);
  const representative = ordered[0] || {};
  const supporting = ordered.filter((item) => assertionPolarity(item) === "support");
  const conflicting = ordered.filter((item) => assertionPolarity(item) === "contradict");
  const evidence = dedupeEvidence(ordered.flatMap((item) => item.evidence || []));
  return {
    ...representative,
    data: mergeRelationData(ordered),
    assertionIds: ordered.map((item) => item.id).filter(Boolean),
    assertionCount: ordered.length,
    supportCount: supporting.length,
    conflictCount: conflicting.length,
    sourceCoverage: buildSourceCoverage(evidence, ordered),
    reviewStatus: resolveReviewStatus(ordered, conflicting),
    evidence
  };
}

function relationKey(relation = {}) {
  return [
    relation.subject?.id || "",
    relation.predicate || "",
    relation.object?.id || "",
    aggregationScopeKey(relation)
  ].join("\u0000");
}

function aggregationScopeKey(relation = {}) {
  if (relation.predicate === "person_current_role_at_company") return "";
  return relation.scopeKey || "";
}

function mergeRelationData(assertions = []) {
  const representativeData = assertions[0]?.data && typeof assertions[0].data === "object"
    ? assertions[0].data
    : {};
  const roles = normalizePersonRoles(assertions.map((item) => item.data?.role).filter(Boolean));
  return {
    ...representativeData,
    ...(roles.length ? { role: roles.join("、"), roles } : {})
  };
}

function assertionPolarity(assertion = {}) {
  const value = String(
    assertion.data?.polarity
    || assertion.data?.assertionPolarity
    || ""
  ).trim().toLowerCase();
  return ["contradict", "contradicts", "negative", "refute", "refutes"].includes(value)
    ? "contradict"
    : "support";
}

function compareAssertions(left = {}, right = {}) {
  const trustDifference = trustRank(right.trustTier) - trustRank(left.trustTier);
  if (trustDifference) return trustDifference;
  const acceptanceDifference = acceptanceRank(right.acceptanceMode) - acceptanceRank(left.acceptanceMode);
  if (acceptanceDifference) return acceptanceDifference;
  return Number(right.confidence || 0) - Number(left.confidence || 0);
}

function trustRank(value) {
  return TRUST_TIER_RANK[String(value || "").trim()] || 0;
}

function acceptanceRank(value) {
  return {
    manual_confirmed: 3,
    auto_accepted: 2,
    derived: 1
  }[String(value || "").trim()] || 0;
}

function resolveReviewStatus(assertions, conflicting) {
  if (conflicting.length || assertions.some((item) => item.data?.conflicted === true)) return "conflicted";
  if (assertions.some((item) => item.acceptanceMode === "manual_confirmed")) return "manual_confirmed";
  return "auto_accepted";
}

function dedupeEvidence(evidence = []) {
  const seen = new Set();
  return evidence.filter((item) => {
    const key = item?.id || [
      item?.evidenceType,
      item?.sourceId,
      item?.entryId,
      item?.url,
      item?.section,
      item?.quote
    ].join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildSourceCoverage(evidence, assertions) {
  return {
    assertionCount: assertions.length,
    evidenceCount: evidence.length,
    sourceCount: uniqueCount(evidence, "sourceId"),
    entryCount: uniqueCount(evidence, "entryId"),
    urlCount: uniqueCount(evidence, "url"),
    ownerCount: new Set(assertions.map((item) => `${item.ownerType || ""}:${item.ownerId || ""}`)).size
  };
}

function uniqueCount(items, key) {
  return new Set(items.map((item) => String(item?.[key] || "").trim()).filter(Boolean)).size;
}

module.exports = {
  aggregateRelationGroup,
  aggregateRelations,
  assertionPolarity,
  aggregationScopeKey,
  relationKey
};
