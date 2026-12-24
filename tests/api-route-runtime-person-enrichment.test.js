"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonEnrichmentStateAdapter
} = require("../routes/api-route-runtime-factory.js");

test("API runtime selects the conditional person enrichment repository in Postgres mode", async () => {
  const commits = [];
  const repository = {
    readPersonEnrichmentState: async () => ({ entries: [{ id: "person", type: "人物", entryRevision: 1 }] }),
    readPersonEnrichmentCompanies: async () => [],
    commitPersonEnrichmentEntries: async entries => {
      commits.push(entries);
      return { ok: true };
    },
    readEntryById: async id => ({ id, type: "人物", entryRevision: 2 })
  };
  const adapter = createPersonEnrichmentStateAdapter({ postgresWikiStore: repository });
  const mutation = await adapter.readPersonMutation("person");
  mutation.entry.summary = "updated";
  await adapter.writePersonMutation(mutation);
  assert.equal(commits.length, 1);
  assert.equal(commits[0][0].summary, "updated");
});

test("API runtime refuses a partial Postgres person repository on use instead of falling back to full state", async () => {
  const adapter = createPersonEnrichmentStateAdapter({
    postgresWikiStore: { readPersonEnrichmentState: async () => ({ entries: [] }) }
  });
  await assert.rejects(
    () => adapter.readPersonMutation("person"),
    error => error.code === "PERSON_ENRICHMENT_REPOSITORY_UNAVAILABLE"
      && /capabilities are incomplete/.test(error.message)
  );
});
