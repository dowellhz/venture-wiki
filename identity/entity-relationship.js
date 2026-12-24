"use strict";

const { createHash } = require("node:crypto");

function createEntityRelationship({
  subjectIdentityId,
  predicate,
  objectIdentityId,
  scopeKey = "",
  sourceRevision,
  confidence = null,
  evidence = {},
  data = {},
  now = new Date().toISOString()
} = {}) {
  const subjectId = requiredString(subjectIdentityId, "subjectIdentityId");
  const objectId = requiredString(objectIdentityId, "objectIdentityId");
  if (subjectId === objectId) throw new Error("relationship endpoints must differ");
  const normalizedPredicate = normalizePredicate(predicate);
  const scope = String(scopeKey || "").trim();
  const relationshipId = `entity-relationship-${sha256([
    subjectId, normalizedPredicate, objectId, scope
  ].join(":"))}`;
  return Object.freeze({
    relationshipId,
    subjectIdentityId: subjectId,
    predicate: normalizedPredicate,
    objectIdentityId: objectId,
    scopeKey: scope,
    status: "active",
    revision: 1,
    sourceRevision: requiredString(sourceRevision, "sourceRevision"),
    confidence: normalizeConfidence(confidence),
    evidence: objectValue(evidence),
    data: objectValue(data),
    createdAt: normalizeTimestamp(now),
    updatedAt: normalizeTimestamp(now)
  });
}

function normalizePredicate(value) {
  const predicate = requiredString(value, "predicate").toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(predicate)) {
    throw new Error("predicate must use lowercase snake_case");
  }
  return predicate;
}

function normalizeConfidence(value) {
  if (value === null || value === undefined || value === "") return null;
  const confidence = Number(value);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("confidence must be between 0 and 1");
  }
  return confidence;
}

function normalizeTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("now must be a valid timestamp");
  return date.toISOString();
}

function objectValue(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

module.exports = { createEntityRelationship, normalizePredicate };
