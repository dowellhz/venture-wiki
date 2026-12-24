"use strict";

const {
  clonePerson,
  commitLocalPersonEnrichmentTarget
} = require("./person-enrichment-target-commit.js");
const {
  readLocalPersonEntriesProjection
} = require("./person-enrichment-state-projection.js");

function createLocalPersonSourceEnrichmentStateAdapter({
  readState,
  writeState,
  readClientState = null,
  appendAuditEvent = async () => {},
  syncPersonLinks = () => {},
  now = () => new Date().toISOString(),
  actor = "person-enrichment-service"
} = {}) {
  async function readPersonState(scope, detail = {}) {
    return readLocalPersonEntriesProjection({
      readState,
      appendAuditEvent,
      actor,
      operation: scope,
      detail
    });
  }

  async function readPersonMutation(entryId) {
    const state = await readPersonState("person.mutation.read", { entryId });
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const index = entries.findIndex((entry) => entry?.id === entryId);
    const entry = index >= 0 ? entries[index] : null;
    return { state, entries, index, entry, baselinePerson: clonePerson(entry) };
  }

  async function writePersonMutation(mutation = {}, options = {}) {
    const next = await commitLocalPersonEnrichmentTarget({
      readState,
      writeState,
      person: mutation.entry,
      baselinePerson: mutation.baselinePerson,
      syncPersonLinks,
      syncLinks: true,
      now,
      appendAuditEvent,
      actor,
      operation: options.source || "person_enrichment"
    });
    mutation.state = next;
    mutation.entries = next.entries;
    mutation.index = next.entries.findIndex((entry) => entry?.id === mutation.entry?.id);
    mutation.entry = mutation.index >= 0 ? next.entries[mutation.index] : null;
    return next;
  }

  async function readResponseState(fallbackState = null) {
    return readClientState ? await readClientState() : fallbackState || await readPersonState("person.response_state");
  }

  return {
    readPersonMutation,
    writePersonMutation,
    readPersonState,
    readResponseState
  };
}

module.exports = {
  createLocalPersonSourceEnrichmentStateAdapter
};
