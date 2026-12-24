"use strict";

const { createHash } = require("node:crypto");
const {
  normalizeCompanyLookupName,
  normalizeUsCompanyIdentityName
} = require("../shared/company-name-normalizer.js");
const { normalizePersonNameIdentity } = require("../shared/person-name-equivalence.js");

const ENTITY_TYPES = new Set(["company", "person", "organization"]);
const RESOLUTION_OUTCOMES = new Set(["matched", "create_new", "manual_review", "rejected"]);
const STRONG_EXTERNAL_IDENTIFIER_TYPES = new Set([
  "cn_unified_social_credit_code",
  "registration_number",
  "lei"
]);

function createEntityIdentity({
  entityType,
  name,
  scopeKey,
  canonicalResourceType,
  canonicalResourceId,
  data = {},
  now = new Date().toISOString()
} = {}) {
  const type = normalizeEntityType(entityType);
  const scope = requiredString(scopeKey, "scopeKey");
  const resourceType = requiredString(canonicalResourceType, "canonicalResourceType");
  const resourceId = requiredString(canonicalResourceId, "canonicalResourceId");
  const canonicalKey = buildCanonicalKey({ entityType: type, name, scopeKey: scope });
  const identityId = `identity-${sha256(`${type}:${resourceType}:${resourceId}`)}`;
  return Object.freeze({
    identityId,
    entityType: type,
    canonicalKey,
    scopeKey: scope,
    canonicalResourceType: resourceType,
    canonicalResourceId: resourceId,
    status: "active",
    revision: 1,
    data: data && typeof data === "object" ? data : {},
    createdAt: normalizeTimestamp(now),
    updatedAt: normalizeTimestamp(now)
  });
}

function createEntityAlias({
  identityId,
  entityType,
  alias,
  scopeKey = "",
  locale = "",
  sourceType = "",
  confidence = null,
  evidence = {}
} = {}) {
  const type = normalizeEntityType(entityType);
  const aliasText = requiredString(alias, "alias");
  const aliasKey = normalizeAliasKey(type, aliasText, scopeKey);
  const id = requiredString(identityId, "identityId");
  return Object.freeze({
    aliasId: `alias-${sha256(`${id}:${aliasKey}`)}`,
    identityId: id,
    entityType: type,
    aliasKey,
    aliasText,
    locale: String(locale || ""),
    sourceType: String(sourceType || ""),
    confidence: normalizeConfidence(confidence),
    evidence: evidence && typeof evidence === "object" ? evidence : {},
    status: "active"
  });
}

function createEntityResolutionDecision({
  subjectType,
  subjectId,
  subjectRevision,
  policyVersion,
  outcome,
  identityId = "",
  confidence = null,
  evidence = {},
  reason = "",
  decidedBy = "identity-resolver",
  decidedAt = new Date().toISOString()
} = {}) {
  const normalizedOutcome = requiredString(outcome, "outcome");
  if (!RESOLUTION_OUTCOMES.has(normalizedOutcome)) throw new Error(`unsupported resolution outcome: ${normalizedOutcome}`);
  const normalized = {
    subjectType: requiredString(subjectType, "subjectType"),
    subjectId: requiredString(subjectId, "subjectId"),
    subjectRevision: requiredString(subjectRevision, "subjectRevision"),
    policyVersion: requiredString(policyVersion, "policyVersion"),
    outcome: normalizedOutcome,
    identityId: String(identityId || ""),
    confidence: normalizeConfidence(confidence),
    evidence: evidence && typeof evidence === "object" ? evidence : {},
    reason: String(reason || ""),
    decidedBy: String(decidedBy || "identity-resolver"),
    decidedAt: normalizeTimestamp(decidedAt)
  };
  const decisionFingerprint = sha256(stableStringify({
    outcome: normalized.outcome,
    identityId: normalized.identityId,
    confidence: normalized.confidence,
    evidence: normalized.evidence,
    reason: normalized.reason
  }));
  return Object.freeze({
    decisionId: `identity-decision-${sha256(`${normalized.subjectType}:${normalized.subjectId}:${normalized.subjectRevision}:${normalized.policyVersion}:${decisionFingerprint}`)}`,
    ...normalized,
    decisionFingerprint
  });
}

function createEntityExternalIdentifier({
  identityId,
  entityType,
  identifierType,
  identifierValue,
  scopeKey = "",
  confidence = null,
  evidence = {}
} = {}) {
  const type = normalizeEntityType(entityType);
  const normalizedType = requiredString(identifierType, "identifierType").toLowerCase();
  const value = requiredString(identifierValue, "identifierValue");
  const key = normalizeExternalIdentifierKey(normalizedType, value);
  const id = requiredString(identityId, "identityId");
  const scope = String(scopeKey || "").trim();
  return Object.freeze({
    identifierId: `entity-identifier-${sha256(`${type}:${normalizedType}:${key}:${scope}`)}`,
    identityId: id,
    entityType: type,
    identifierType: normalizedType,
    identifierKey: key,
    identifierValue: value,
    scopeKey: scope,
    confidence: normalizeConfidence(confidence),
    evidence: evidence && typeof evidence === "object" ? evidence : {},
    status: "active"
  });
}

function buildCanonicalKey({ entityType, name, scopeKey } = {}) {
  const type = normalizeEntityType(entityType);
  const normalizedName = normalizeAliasKey(type, name, scopeKey);
  if (!normalizedName) throw new Error("name must produce a canonical key");
  return normalizedName;
}

function normalizeAliasKey(entityType, value, scopeKey = "") {
  if (entityType === "person") return normalizePersonNameIdentity(value);
  return String(scopeKey || "").startsWith("cn:")
    ? normalizeCompanyLookupName(value)
    : normalizeUsCompanyIdentityName(value);
}

function normalizeExternalIdentifierKey(identifierType, value) {
  const type = requiredString(identifierType, "identifierType").toLowerCase();
  const text = requiredString(value, "identifierValue").trim();
  if (type === "domain" || type === "website_domain") {
    const urlText = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
    try {
      return new URL(urlText).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      throw new Error("identifierValue must contain a valid domain");
    }
  }
  if (STRONG_EXTERNAL_IDENTIFIER_TYPES.has(type)) {
    return text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  return text.toLowerCase().replace(/\s+/g, " ");
}

function normalizeEntityType(value) {
  const type = String(value || "").trim();
  if (!ENTITY_TYPES.has(type)) throw new Error("entityType must be company, person or organization");
  return type;
}

function normalizeConfidence(value) {
  if (value === null || value === undefined || value === "") return null;
  const confidence = Number(value);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("confidence must be between 0 and 1");
  return confidence;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function normalizeTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("timestamp must be valid");
  return date.toISOString();
}

module.exports = {
  ENTITY_TYPES,
  RESOLUTION_OUTCOMES,
  STRONG_EXTERNAL_IDENTIFIER_TYPES,
  buildCanonicalKey,
  createEntityAlias,
  createEntityExternalIdentifier,
  createEntityIdentity,
  createEntityResolutionDecision,
  normalizeAliasKey,
  normalizeExternalIdentifierKey
};
