"use strict";

const { syncPersonLinksToCompanies } = require("../../../person/services/company-people-link-service.js");

function createPostgresPersonEnrichmentStateAdapter({
  postgresWikiStore,
  readClientState = null,
  syncPersonLinks = syncPersonLinksToCompanies,
  now = () => new Date().toISOString()
} = {}) {
  function hasAccess() {
    return Boolean(
      postgresWikiStore?.readEntryById
      && postgresWikiStore?.readEntriesByType
      && postgresWikiStore?.commitPersonEnrichmentMutation
    );
  }

  async function readPersonMutation(entryId) {
    requireAccess();
    const [person, companies] = await Promise.all([
      postgresWikiStore.readEntryById(entryId),
      postgresWikiStore.readEntriesByType("公司")
    ]);
    const entries = dedupeEntries([person, ...(companies || [])]);
    const index = entries.findIndex((entry) => entry?.id === entryId);
    return {
      state: { entries, sources: [], drafts: [], pipeline: [] },
      entries,
      index,
      entry: index >= 0 ? entries[index] : null
    };
  }

  async function readPersonState(_scope, { entryId = "" } = {}) {
    requireAccess();
    const entry = entryId ? await postgresWikiStore.readEntryById(entryId) : null;
    return { entries: entry ? [entry] : [], sources: [], drafts: [], pipeline: [] };
  }

  async function writePersonMutation(mutation = {}, options = {}) {
    requireAccess();
    const person = mutation.entry;
    if (!person?.id || person.type !== "人物") throw new Error("Person entry required");
    const beforeLinks = new Map(
      (mutation.state?.entries || [])
        .filter((entry) => entry?.type === "公司" && entry.id)
        .map((entry) => [entry.id, JSON.stringify(entry.peopleLinks || [])])
    );
    syncPersonLinks(mutation.state, person, { now: now() });
    const changedCompanies = (mutation.state?.entries || []).filter((entry) => (
      entry?.type === "公司"
      && entry.id
      && beforeLinks.get(entry.id) !== JSON.stringify(entry.peopleLinks || [])
    ));
    const result = await postgresWikiStore.commitPersonEnrichmentMutation({
      person,
      changedCompanies,
      actor: options.actor,
      reason: options.reason,
      source: options.source,
      auditType: options.auditType
    });
    if (!result?.ok) throw new Error(result?.error || "Person enrichment commit failed");
    person.entryRevision = result.revision;
    return result;
  }

  async function readResponseState(fallbackState = null) {
    return typeof readClientState === "function" ? readClientState() : fallbackState;
  }

  function requireAccess() {
    if (!hasAccess()) throw new Error("Person enrichment repository unavailable");
  }

  return { hasAccess, readPersonMutation, readPersonState, writePersonMutation, readResponseState };
}

function dedupeEntries(entries = []) {
  return Array.from(new Map(entries.filter((entry) => entry?.id).map((entry) => [entry.id, entry])).values());
}

module.exports = { createPostgresPersonEnrichmentStateAdapter };
