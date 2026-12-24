"use strict";

const ENTRY_PRESENTATION_STORE_METHODS = Object.freeze([
  "markEntryPresentationsStale",
  "readEntryPresentation",
  "readEntryPresentationCandidates",
  "readLatestEntryPresentation",
  "upsertEntryPresentation"
]);

function createEntryPresentationRepository({ postgresStore, localStore } = {}) {
  const selected = postgresStore?.isEnabled?.() ? postgresStore : localStore;
  const mode = selected === postgresStore ? "Postgres" : "local file";
  assertPresentationStore(selected, mode);
  return Object.freeze(Object.fromEntries(ENTRY_PRESENTATION_STORE_METHODS.map((method) => [
    method,
    selected[method].bind(selected)
  ])));
}

function assertPresentationStore(store, mode) {
  const missing = ENTRY_PRESENTATION_STORE_METHODS.filter((method) => typeof store?.[method] !== "function");
  if (missing.length) {
    throw new Error(`${mode} presentation store is incomplete: ${missing.join(", ")}`);
  }
}

module.exports = { ENTRY_PRESENTATION_STORE_METHODS, createEntryPresentationRepository };
