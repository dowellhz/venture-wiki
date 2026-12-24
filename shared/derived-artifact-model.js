"use strict";

const { createHash } = require("node:crypto");

function createDerivedArtifactDescriptor({
  artifactType,
  transformKey,
  transformVersion = 1,
  sourceRevision = "",
  dependencies = {}
} = {}) {
  const normalized = {
    artifactType: String(artifactType || "").trim(),
    transformKey: String(transformKey || "").trim(),
    transformVersion: String(transformVersion || "1").trim(),
    sourceRevision: String(sourceRevision || "").trim(),
    dependencies: normalizeValue(dependencies)
  };
  if (!normalized.artifactType) throw new TypeError("derived artifact type required");
  if (!normalized.transformKey) throw new TypeError("derived artifact transform key required");
  const dependencyHash = stableHash(normalized.dependencies);
  return Object.freeze({
    artifactType: normalized.artifactType,
    transformKey: normalized.transformKey,
    transformVersion: normalized.transformVersion,
    sourceRevision: normalized.sourceRevision,
    dependencyHash,
    revision: stableHash({ ...normalized, dependencyHash })
  });
}

function isDerivedArtifactCurrent(metadata = {}, expected = {}) {
  const actual = metadata?.derivation || metadata;
  return Boolean(expected.revision && actual?.revision === expected.revision);
}

function createDerivedArtifactState(record) {
  if (!record) return { exists: false, id: "", contentHash: "", derivationRevision: "" };
  return {
    exists: true,
    id: record.id || "",
    contentHash: record.contentHash || "",
    derivationRevision: record.metadata?.derivation?.revision || record.derivationRevision || ""
  };
}

function matchesDerivedArtifactState(current, expected = {}) {
  if (expected.exists === false) return !current;
  if (!current) return false;
  return String(current.contentHash || "") === String(expected.contentHash || "")
    && String(current.derivationRevision || "") === String(expected.derivationRevision || "");
}

function planDerivedArtifactSet({ desired = [], current = [], keyOf, descriptorOf } = {}) {
  if (typeof keyOf !== "function") throw new TypeError("derived artifact keyOf required");
  const readDescriptor = typeof descriptorOf === "function"
    ? descriptorOf
    : (item) => item?.metadata?.derivation || item?.derivation || {};
  const currentByKey = new Map(current.map((item) => [keyOf(item), item]));
  const inserted = [];
  const updated = [];
  const unchanged = [];
  for (const item of desired) {
    const key = keyOf(item);
    const existing = currentByKey.get(key);
    currentByKey.delete(key);
    if (!existing) inserted.push(item);
    else if (isDerivedArtifactCurrent(readDescriptor(existing), readDescriptor(item))) unchanged.push(item);
    else updated.push(item);
  }
  return {
    inserted,
    updated,
    unchanged,
    deleted: Array.from(currentByKey.values())
  };
}

function stableHash(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

function stableSerialize(value) {
  return JSON.stringify(normalizeValue(value));
}

function normalizeValue(value) {
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((result, key) => {
    const item = value[key];
    if (item !== undefined) result[key] = normalizeValue(item);
    return result;
  }, {});
}

module.exports = {
  createDerivedArtifactState,
  createDerivedArtifactDescriptor,
  isDerivedArtifactCurrent,
  matchesDerivedArtifactState,
  planDerivedArtifactSet,
  stableSerialize
};
