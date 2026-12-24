"use strict";

const TRANSITIONS = Object.freeze({
  queued: new Set(["running", "failed", "stale"]),
  running: new Set(["ready", "failed", "stale"]),
  ready: new Set(["queued", "stale"]),
  failed: new Set(["queued", "stale"]),
  stale: new Set(["queued"])
});

function transitionEntryPresentationArtifact(record = {}, nextStatus, patch = {}, { now = () => new Date().toISOString() } = {}) {
  const current = String(record.status || "").trim();
  const next = String(nextStatus || "").trim();
  if (!current && next !== "queued") throw new Error(`invalid presentation artifact transition: missing -> ${next}`);
  if (current && !TRANSITIONS[current]?.has(next) && current !== next) {
    throw new Error(`invalid presentation artifact transition: ${current} -> ${next}`);
  }
  const updatedAt = normalizeTime(now());
  return {
    ...record,
    ...patch,
    status: next,
    createdAt: record.createdAt || updatedAt,
    updatedAt,
    readyAt: next === "ready" ? updatedAt : (record.readyAt || ""),
    staleAt: next === "stale" ? updatedAt : (record.staleAt || "")
  };
}

function createQueuedEntryPresentationArtifact(record = {}, options = {}) {
  return transitionEntryPresentationArtifact(record, "queued", {
    ...record,
    error: "",
    staleAt: ""
  }, options);
}

function normalizeTime(value) {
  const resolved = typeof value === "function" ? value() : value;
  const date = resolved instanceof Date ? resolved : new Date(resolved);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

module.exports = {
  createQueuedEntryPresentationArtifact,
  transitionEntryPresentationArtifact
};
