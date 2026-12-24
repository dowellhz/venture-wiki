"use strict";

const {
  buildPersonCompanyKeySet,
  mergeCommittedCompanyEntry,
  mergeCommittedPersonEntry
} = require("./postgres-entry-merge-utils.js");
const {
  readMatchingCompanyEntryWithClient
} = require("./wiki-store/postgres-company-match-candidate-store.js");

function createEntryCommitTargetResolver() {
  async function resolveApprovedEntryCommitTarget(client, entry = {}) {
    if (entry?.type !== "公司") return { entry, merged: false };
    const existing = await readMatchingCompanyEntryWithClient(client, entry, { lockCandidates: true });
    if (!existing || existing.id === entry.id) return { entry, merged: false };
    return { entry: mergeCommittedCompanyEntry(existing, entry), merged: true };
  }

  async function resolveRelatedEntryCommitTarget(client, entry = {}) {
    if (entry?.type !== "人物") return { entry, merged: false };
    const existing = await findMatchingPersonEntryForCommit(client, entry);
    if (!existing || existing.id === entry.id) return { entry, merged: false };
    return { entry: mergeCommittedPersonEntry(existing, entry), merged: true };
  }

  return Object.freeze({ resolveApprovedEntryCommitTarget, resolveRelatedEntryCommitTarget });
}

async function findMatchingPersonEntryForCommit(client, entry = {}) {
  const title = String(entry?.title || "").trim();
  if (!title) return null;
  const result = await client.query(
    "SELECT data FROM wiki_entries WHERE entry_type = '人物' AND title = $1 FOR UPDATE",
    [title]
  );
  const incomingCompanies = buildPersonCompanyKeySet(entry);
  return (result.rows || []).map((row) => row.data).filter(Boolean).find((person) => {
    if (person.id === entry.id) return true;
    const existingCompanies = buildPersonCompanyKeySet(person);
    if (!incomingCompanies.size || !existingCompanies.size) return false;
    return Array.from(incomingCompanies).some((company) => existingCompanies.has(company));
  }) || null;
}

module.exports = { createEntryCommitTargetResolver, findMatchingPersonEntryForCommit };
