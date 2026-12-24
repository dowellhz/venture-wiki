"use strict";

const { ensureCollections } = require("../../../person/ceo/person-ceo-job-state.js");
const { syncPersonLinksToCompanies } = require("../../../person/services/company-people-link-service.js");

function createPostgresPersonCeoEnrichmentStateAdapter({
  wikiRepositoryV2,
  syncPersonLinks = syncPersonLinksToCompanies,
  now = () => new Date().toISOString()
} = {}) {
  const entries = wikiRepositoryV2?.entries;

  function hasStateAccess() {
    return Boolean(
      entries?.getById
      && entries?.commitPersonEnrichmentMutation
      && entries?.listByType
    );
  }

  async function readStateForStart({ personId, companyId } = {}) {
    requireAccess();
    const [person, company] = await Promise.all([
      entries.getById(personId),
      entries.getById(companyId)
    ]);
    return buildEntryState([person, company]);
  }

  async function writeStartedState(state, { personId } = {}) {
    requireAccess();
    const person = findPerson(state, personId);
    if (!person) throw new Error("Person entry not found for enrichment start");
    const result = await entries.commitPersonEnrichmentMutation({
      person,
      changedCompanies: [],
      actor: "人物 CEO 补全队列",
      reason: "人物 CEO 补全开始",
      source: "person_ceo_enrichment_start",
      auditType: "person.ceo_enrichment.started_committed"
    });
    assertCommit(result, "Person enrichment start update failed");
    person.entryRevision = result.revision;
  }

  async function readLatestState({ personId, companyId } = {}) {
    requireAccess();
    const [person, companyRecords] = await Promise.all([
      entries.getById(personId),
      entries.listByType("公司")
    ]);
    const companies = Array.isArray(companyRecords) ? companyRecords : [];
    if (companyId && !(companies || []).some((company) => company?.id === companyId)) {
      const company = await entries.getById(companyId);
      if (company) companies.push(company);
    }
    return buildEntryState([person, ...(companies || [])]);
  }

  async function writeCompletedState(state, person, detail = {}) {
    requireAccess();
    const beforeLinks = new Map(
      (state.entries || [])
        .filter((entry) => entry?.type === "公司" && entry.id)
        .map((entry) => [entry.id, serializePeopleLinks(entry.peopleLinks)])
    );
    syncPersonLinks(state, person, { now: now() });
    const changedCompanies = (state.entries || []).filter((entry) => (
      entry?.type === "公司"
      && entry.id
      && beforeLinks.get(entry.id) !== serializePeopleLinks(entry.peopleLinks)
    ));
    const result = await entries.commitPersonEnrichmentMutation({
      person,
      changedCompanies,
      actor: detail.actor || "人物 CEO 补全队列",
      reason: detail.reason || "人物 CEO 公开资料补全",
      source: "person_ceo_enrichment",
      auditType: "person.ceo_enrichment.entry_committed"
    });
    assertCommit(result, "Person enrichment atomic completion update failed");
    person.entryRevision = result.revision;
    return result;
  }

  async function writeFailedState(_state, person) {
    requireAccess();
    const result = await entries.commitPersonEnrichmentMutation({
      person,
      changedCompanies: [],
      actor: "人物 CEO 补全队列",
      reason: "人物 CEO 补全失败状态保留",
      source: "person_ceo_enrichment_failure",
      auditType: "person.ceo_enrichment.failure_retained"
    });
    assertCommit(result, "Person enrichment failure update failed");
    person.entryRevision = result.revision;
    return result;
  }

  function requireAccess() {
    if (!hasStateAccess()) throw new Error("Person CEO enrichment repository unavailable");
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

function buildEntryState(records = []) {
  const state = {
    entries: dedupeEntries(records),
    sources: [],
    drafts: [],
    pipeline: []
  };
  ensureCollections(state);
  return state;
}

function dedupeEntries(records = []) {
  const byId = new Map();
  for (const entry of records || []) {
    if (entry?.id) byId.set(entry.id, entry);
  }
  return Array.from(byId.values());
}

function findPerson(state = {}, personId = "") {
  return (state.entries || []).find((entry) => entry?.id === personId && entry.type === "人物") || null;
}

function serializePeopleLinks(links = []) {
  return JSON.stringify(Array.isArray(links) ? links : []);
}

function assertCommit(result, fallbackMessage) {
  if (result?.ok === false) throw new Error(result.error || fallbackMessage);
}

module.exports = {
  createPostgresPersonCeoEnrichmentStateAdapter
};
