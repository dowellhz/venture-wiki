"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIngestStateRepository
} = require("../ingest/ingest-state-repository.js");

test("ingest state repository loads targeted context and merges approval records without overwriting generated records", async () => {
  const contextQueries = [];
  const state = {
    entries: [{ id: "entry_generated", title: "Generated" }],
    drafts: [{ id: "draft_1" }],
    sources: [{ id: "source_generated" }],
    pipeline: [{ id: "pipe_generated" }]
  };
  const repository = createIngestStateRepository({
    wikiRepositoryV2: {
      ingest: {
        readContext: async (query) => {
          contextQueries.push(query);
          return state;
        },
        commitResults: async () => ({ ok: true })
      },
      drafts: {
        readApprovalContext: async () => ({
          entries: [{ id: "entry_existing" }, { id: "entry_generated", title: "Stale" }],
          sources: [{ id: "source_existing" }],
          pipeline: []
        }),
        commitApproval: async () => ({ ok: true })
      }
    }
  });

  assert.equal(await repository.loadContext({
    companyName: "示例公司",
    entryType: "公司",
    sourceFingerprints: ["fingerprint"]
  }), state);
  await repository.prepareApprovalState(state, { id: "draft_1", type: "公司" });
  await repository.refreshContext(state, {
    companyName: "示例公司",
    entryType: "公司",
    sourceFingerprints: ["fingerprint_after_enrichment"]
  });

  assert.deepEqual(contextQueries, [
    {
      companyName: "示例公司",
      entryName: "",
      entryType: "公司",
      sourceFingerprints: ["fingerprint"]
    },
    {
      companyName: "示例公司",
      entryName: "",
      entryType: "公司",
      sourceFingerprints: ["fingerprint_after_enrichment"]
    }
  ]);
  assert.deepEqual(state.entries.map((entry) => entry.id), ["entry_generated", "entry_existing"]);
  assert.equal(state.entries[0].title, "Generated");
  assert.deepEqual(state.sources.map((source) => source.id), ["source_generated", "source_existing"]);
});
