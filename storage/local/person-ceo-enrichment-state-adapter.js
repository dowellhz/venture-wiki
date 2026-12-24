"use strict";

const { ensureCollections } = require("../../person/ceo/person-ceo-job-state.js");
const {
  clonePerson,
  commitLocalPersonEnrichmentTarget
} = require("./person-enrichment-target-commit.js");
const {
  readLocalPersonEntriesProjection
} = require("./person-enrichment-state-projection.js");

function createLocalPersonCeoEnrichmentStateAdapter({
  readState,
  writeState,
  appendAuditEvent = async () => {},
  syncPersonLinks = () => {},
  now = () => new Date().toISOString(),
  actor = "person-ceo-enrichment-service"
} = {}) {
  const stateBaselines = new WeakMap();

  function hasStateAccess() {
    return typeof readState === "function" && typeof writeState === "function";
  }

  async function readStateForStart(detail = {}) {
    const state = await readLocalPersonEntriesProjection({
      readState,
      appendAuditEvent,
      actor,
      operation: "person.ceo_enrichment.start.read",
      detail
    });
    ensureCollections(state);
    rememberPersonBaseline(state, detail.personId);
    return state;
  }

  async function writeStartedState(state, detail = {}) {
    return commitPersonState(state, findPerson(state, detail.personId), detail, {
      operation: "ceo_enrichment_start"
    });
  }

  async function readLatestState(detail = {}) {
    const state = await readLocalPersonEntriesProjection({
      readState,
      appendAuditEvent,
      actor,
      operation: "person.ceo_enrichment.latest.read",
      detail
    });
    ensureCollections(state);
    rememberPersonBaseline(state, detail.personId);
    return state;
  }

  async function writeCompletedState(state, person, detail = {}) {
    return commitPersonState(state, person, detail, {
      operation: "ceo_enrichment_completed",
      syncLinks: true
    });
  }

  async function writeFailedState(state, person, detail = {}) {
    return commitPersonState(state, person, detail, {
      operation: "ceo_enrichment_failed"
    });
  }

  function rememberPersonBaseline(state, personId) {
    const person = findPerson(state, personId);
    stateBaselines.set(state, clonePerson(person));
  }

  async function commitPersonState(state, person, detail, { operation, syncLinks = false }) {
    const next = await commitLocalPersonEnrichmentTarget({
      readState,
      writeState,
      person,
      baselinePerson: stateBaselines.get(state),
      syncPersonLinks,
      syncLinks,
      now,
      appendAuditEvent,
      actor,
      operation
    });
    rememberPersonBaseline(next, detail.personId || person?.id);
    return next;
  }

  return {
    hasStateAccess,
    readStateForStart,
    writeStartedState,
    readLatestState,
    writeCompletedState,
    writeFailedState
  };
}

function findPerson(state = {}, personId = "") {
  return (state.entries || []).find((entry) => entry?.id === personId && entry.type === "人物") || null;
}

module.exports = {
  createLocalPersonCeoEnrichmentStateAdapter
};
