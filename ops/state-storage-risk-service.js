"use strict";

const DEFAULT_THRESHOLDS = Object.freeze({
  dataBytes: 2 * 1024 * 1024 * 1024,
  stateFileBytes: 32 * 1024 * 1024,
  objectsBytes: 1024 * 1024 * 1024
});

function evaluateStateStorageRisk({ filesystem = {}, state = {}, thresholds = {} } = {}) {
  const limits = { ...DEFAULT_THRESHOLDS, ...positiveThresholds(thresholds) };
  const measurements = {
    dataBytes: Number(filesystem.dataBytes || 0),
    stateFileBytes: Number(state.fileBytes || 0),
    objectsBytes: Number(filesystem.objectsBytes || 0)
  };
  const warnings = Object.entries(measurements)
    .filter(([key, bytes]) => bytes >= limits[key])
    .map(([key, bytes]) => ({ key, bytes, limitBytes: limits[key], ratio: bytes / limits[key] }));
  return { ok: warnings.length === 0, thresholds: limits, measurements, warnings };
}

function planObjectRetention({ state = {}, files = [], minAgeMs = 7 * 24 * 60 * 60 * 1000, nowMs = Date.now() } = {}) {
  const references = collectObjectReferences(state);
  const cutoff = nowMs - Math.max(0, Number(minAgeMs || 0));
  const orphaned = files.filter((file) => (
    isObjectPath(file.path)
    && !references.has(normalizePath(file.path))
    && Number(file.modifiedAtMs || 0) <= cutoff
  ));
  return {
    mode: "dry-run",
    referenceScope: "state_snapshot",
    deletionAuthorized: false,
    referencedFiles: references.size,
    scannedFiles: files.length,
    orphanedFiles: orphaned.length,
    orphanedBytes: orphaned.reduce((total, file) => total + Number(file.bytes || 0), 0),
    candidates: orphaned.map((file) => ({ path: normalizePath(file.path), bytes: Number(file.bytes || 0) }))
  };
}

function collectObjectReferences(value, references = new Set(), seen = new Set()) {
  if (typeof value === "string") {
    if (isObjectPath(value)) references.add(normalizePath(value));
    return references;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return references;
  seen.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    collectObjectReferences(child, references, seen);
  }
  return references;
}

function isObjectPath(value) {
  return normalizePath(value).startsWith("objects/");
}

function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function positiveThresholds(values) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => Number(value) > 0));
}

module.exports = {
  DEFAULT_THRESHOLDS,
  collectObjectReferences,
  evaluateStateStorageRisk,
  planObjectRetention
};
