"use strict";

const { stableSerialize } = require("../../shared/derived-artifact-model.js");
const { buildPersonCompanyLinks } = require("./company-people-link-service.js");

function createPersonSourceEnrichmentRepositoryAdapter({
  repository,
  readClientState = null,
  syncPersonLinks = () => {},
  now = () => new Date().toISOString()
} = {}) {
  async function readPersonMutation(entryId) {
    const state = await repository.readPersonEnrichmentState(entryId);
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const index = entries.findIndex((entry) => entry?.id === entryId);
    return {
      state,
      entries,
      index,
      entry: index >= 0 ? entries[index] : null
    };
  }

  async function writePersonMutation(mutation = {}) {
    if (mutation.index >= 0 && mutation.entry) mutation.state.entries[mutation.index] = mutation.entry;
    const companyRefs = (mutation.state.entries || []).filter((entry) => entry?.type === "公司");
    const targetCompanyIds = mutation.entry?.type === "人物"
      ? Array.from(buildPersonCompanyLinks(mutation.entry, companyRefs, { now: now() }).keys())
      : [];
    const companies = mutation.entry?.id
      ? await repository.readPersonEnrichmentCompanies(mutation.entry.id, targetCompanyIds)
      : [];
    const companyBaseline = Object.fromEntries(companies.map((entry) => [entry.id, stableSerialize(entry)]));
    const commitState = { entries: [mutation.entry, ...companies].filter(Boolean) };
    if (mutation.entry?.type === "人物") syncPersonLinks(commitState, mutation.entry, { now: now() });
    const changed = commitState.entries.filter((entry) => (
      entry?.id && (entry.id === mutation.entry?.id || companyBaseline[entry.id] !== stableSerialize(entry))
    ));
    const committed = await repository.commitPersonEnrichmentEntries(changed);
    if (!committed?.ok) {
      throw Object.assign(new Error(committed?.error || "Person enrichment commit failed"), {
        ...(committed?.code ? { code: committed.code } : {}),
        ...(committed?.retryable !== undefined ? { retryable: committed.retryable } : {})
      });
    }
    mutation.commit = committed;
    return committed;
  }

  async function readPersonState(_scope, detail = {}) {
    if (!detail.entryId) return { entries: [] };
    const entry = await repository.readEntryById(detail.entryId);
    return { entries: entry ? [entry] : [] };
  }

  async function readResponseState(fallbackState = null) {
    return readClientState ? await readClientState() : fallbackState || { entries: [] };
  }

  return { readPersonMutation, writePersonMutation, readPersonState, readResponseState };
}

module.exports = { createPersonSourceEnrichmentRepositoryAdapter };
