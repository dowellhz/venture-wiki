"use strict";

const { createHash } = require("node:crypto");

const DEFAULT_FRESHNESS_MS = 30 * 24 * 60 * 60 * 1000;
const LEADERSHIP_FIELD_KEYS = new Set([
  "CEO",
  "创始团队",
  "创始人",
  "sections.CEO",
  "sections.创始团队",
  "companyIntroData.basicInfo.CEO"
]);

function buildPersonCeoEnrichmentSignature(person = {}, company = {}) {
  const relevantEvidence = (Array.isArray(company.fieldEvidence) ? company.fieldEvidence : [])
    .filter(isLeadershipEvidence)
    .map((item) => ({
      field: clean(item.fieldKey || item.field || item.section || item.fieldLabel || item.label),
      value: clean(item.value || item.valuePreview),
      sources: normalizeSourceRefs(item.sources || item.sourceRefs)
    }));
  const relevantSourceRevision = digest(stableSerialize({
    companyId: company.id || "",
    ceo: clean(company.sections?.CEO || company.companyIntroData?.basicInfo?.CEO),
    founders: clean(company.sections?.创始团队),
    evidence: relevantEvidence
  }));
  const profileCoverageRevision = digest(stableSerialize({
    personId: person.id || "",
    acceptedFacts: (Array.isArray(person.personFacts) ? person.personFacts : [])
      .filter((fact) => !fact.status || fact.status === "accepted")
      .map((fact) => [fact.factType || "", fact.id || "", fact.updatedAt || ""]),
    evidenceIds: (Array.isArray(person.evidence) ? person.evidence : [])
      .map((item) => item.id || item.sourceId || item.url || "")
      .filter(Boolean),
    coverageStatus: person.personProfile?.coverageStatus || ""
  }));
  return {
    signature: digest([person.id, company.id, relevantSourceRevision, profileCoverageRevision].join("|")),
    relevantSourceRevision,
    profileCoverageRevision
  };
}

function shouldSkipPersonCeoEnrichment(person = {}, signature = {}, options = {}) {
  const profile = person.personProfile || {};
  const updatedAtMs = Date.parse(profile.enrichmentUpdatedAt || "");
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const freshnessMs = Number.isFinite(Number(options.freshnessMs))
    ? Number(options.freshnessMs)
    : DEFAULT_FRESHNESS_MS;
  const fresh = Number.isFinite(updatedAtMs) && nowMs - updatedAtMs <= freshnessMs;
  const coverageSufficient = ["published", "verified", "manual_verified"].includes(
    String(profile.coverageStatus || profile.dataStatus || "")
  ) && (person.personFacts || []).length > 2 && (person.evidence || []).length > 0;
  if (!fresh || !coverageSufficient) return { skip: false, reason: "refresh_required" };
  const previousSignature = String(profile.ceoEnrichmentSignature || "");
  const previousSourceRevision = String(profile.relevantSourceRevision || "");
  if (previousSourceRevision && previousSourceRevision === String(signature.relevantSourceRevision || "")) {
    return {
      skip: true,
      reason: "fresh_relevant_source_revision",
      signature: signature.signature || ""
    };
  }
  if (previousSignature && previousSignature !== String(signature.signature || "")) {
    return { skip: false, reason: "relevant_revision_changed" };
  }
  return {
    skip: true,
    reason: previousSignature ? "fresh_signature_match" : "fresh_profile_coverage",
    signature: signature.signature || ""
  };
}

function isLeadershipEvidence(item = {}) {
  return [item.fieldKey, item.field, item.section, item.fieldLabel, item.label]
    .map(clean)
    .some((value) => LEADERSHIP_FIELD_KEYS.has(value));
}

function normalizeSourceRefs(values = []) {
  return (Array.isArray(values) ? values : [])
    .map((item) => clean(item?.sourceId || item?.id || item?.url || item))
    .filter(Boolean)
    .sort();
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  DEFAULT_FRESHNESS_MS,
  buildPersonCeoEnrichmentSignature,
  shouldSkipPersonCeoEnrichment
};
