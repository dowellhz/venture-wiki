"use strict";

const { createHash } = require("node:crypto");

function createCanonicalNode({
  displayType,
  canonicalRefType,
  canonicalRefId,
  label,
  data = {}
} = {}) {
  const refType = normalizeToken(canonicalRefType);
  const refId = String(canonicalRefId || "").trim();
  const type = normalizeToken(displayType);
  if (!type || !refType || !refId) throw new Error("canonical relation node requires displayType and canonical ref");
  return {
    id: deterministicId("crn", `${refType}:${refId}`),
    displayType: type,
    canonicalRefType: refType,
    canonicalRefId: refId,
    label: String(label || refId).trim() || refId,
    normalizedKey: normalizeKey(label || refId),
    resolutionStatus: "resolved",
    lifecycleStatus: "active",
    data: data && typeof data === "object" ? data : {}
  };
}

function createConceptNode({ displayType, normalizedKey, label, data = {} } = {}) {
  const type = normalizeToken(displayType);
  const key = normalizeKey(normalizedKey || label);
  if (!type || !key) throw new Error("concept relation node requires displayType and normalizedKey");
  return {
    id: deterministicId("crn", `${type}:${key}`),
    displayType: type,
    canonicalRefType: "",
    canonicalRefId: "",
    label: String(label || normalizedKey).trim(),
    normalizedKey: key,
    resolutionStatus: "resolved",
    lifecycleStatus: "active",
    data: data && typeof data === "object" ? data : {}
  };
}

function createAssertion({
  subjectNodeId,
  predicate,
  objectNodeId,
  ownerType,
  ownerId,
  projectorKey,
  sourceRevision,
  trustTier = "authoritative",
  acceptanceMode = "auto_accepted",
  confidence = 1,
  scopeKey = "",
  validFrom = null,
  validTo = null,
  extractorVersion = "",
  data = {}
} = {}) {
  const identity = [
    normalizeToken(ownerType),
    String(ownerId || "").trim(),
    normalizeToken(projectorKey),
    String(subjectNodeId || "").trim(),
    normalizeToken(predicate),
    String(objectNodeId || "").trim(),
    String(scopeKey || "").trim()
  ];
  if (identity.slice(0, 6).some((value) => !value)) throw new Error("relation assertion identity is incomplete");
  return {
    id: deterministicId("cra", identity.join(":")),
    subjectNodeId: identity[3],
    predicate: identity[4],
    objectNodeId: identity[5],
    ownerType: identity[0],
    ownerId: identity[1],
    projectorKey: identity[2],
    sourceRevision: String(sourceRevision || "").trim(),
    trustTier: normalizeToken(trustTier),
    acceptanceMode: normalizeToken(acceptanceMode),
    lifecycleStatus: "active",
    confidence: normalizeConfidence(confidence),
    validFrom,
    validTo,
    scopeKey: String(scopeKey || "").trim(),
    extractorVersion: String(extractorVersion || "").trim(),
    data: data && typeof data === "object" ? data : {}
  };
}

function createEvidence({
  assertionId,
  evidenceType = "domain_record",
  sourceId = "",
  entryId = "",
  section = "",
  url = "",
  quote = "",
  contentHash = "",
  sourceStrength = "",
  data = {}
} = {}) {
  const id = deterministicId("cre", [
    assertionId,
    evidenceType,
    sourceId,
    entryId,
    section,
    contentHash,
    quote
  ].join(":"));
  return {
    id,
    assertionId: String(assertionId || "").trim(),
    evidenceType: normalizeToken(evidenceType),
    sourceId: String(sourceId || "").trim(),
    entryId: String(entryId || "").trim(),
    section: String(section || "").trim(),
    url: String(url || "").trim(),
    quote: String(quote || "").trim(),
    contentHash: String(contentHash || "").trim(),
    sourceStrength: String(sourceStrength || "").trim(),
    data: data && typeof data === "object" ? data : {}
  };
}

function deterministicId(prefix, value) {
  return `${prefix}_${createHash("sha1").update(String(value || "")).digest("hex").slice(0, 20)}`;
}

function normalizeKey(value) {
  return String(value || "").trim().toLocaleLowerCase("zh-Hans-CN").replace(/\s+/g, " ");
}

function normalizeToken(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9_:-]+/g, "_").replace(/^_+|_+$/g, "");
}

function normalizeConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(1, number));
}

module.exports = {
  createCanonicalNode,
  createConceptNode,
  createAssertion,
  createEvidence,
  deterministicId,
  normalizeKey,
  normalizeToken
};
