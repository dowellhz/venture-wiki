"use strict";

function ensureWorkflowCollections(state = {}) {
  if (!Array.isArray(state.entries)) state.entries = [];
  if (!Array.isArray(state.sources)) state.sources = [];
  if (!Array.isArray(state.drafts)) state.drafts = [];
  if (!Array.isArray(state.pipeline)) state.pipeline = [];
  return state;
}

function upsertById(collection, item, options = {}) {
  if (!Array.isArray(collection) || !item?.id) return;
  const next = clonePlainObject(item);
  const index = collection.findIndex((existing) => existing?.id === item.id);
  if (index >= 0) collection[index] = { ...collection[index], ...next };
  else if (options.prepend) collection.unshift(next);
  else collection.push(next);
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function findEntryById(state = {}, entryId = "") {
  return (state.entries || []).find((entry) => entry.id === entryId) || null;
}

function collectPreservedFieldsFromMergeDecisions(decisions = []) {
  return (Array.isArray(decisions) ? decisions : [])
    .filter((decision) => decision?.action === "reject" && decision.field)
    .map((decision) => ({
      field: decision.field,
      reason: decision.reason || ""
    }));
}

function isStaleStateWriteError(error) {
  return /State changed during long-running task|refusing stale content overwrite/i.test(error?.message || String(error || ""));
}

module.exports = {
  ensureWorkflowCollections,
  upsertById,
  clonePlainObject,
  findEntryById,
  collectPreservedFieldsFromMergeDecisions,
  isStaleStateWriteError
};
