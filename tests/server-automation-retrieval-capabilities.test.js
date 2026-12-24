"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRetrievalContentRelationPort,
  createRetrievalSearchIndexPort,
  createRetrievalWikiSearchPort
} = require("../server/server-automation-retrieval-capabilities.js");

test("Retrieval relation port owns durable feedback access", async () => {
  const saved = [];
  const port = createRetrievalContentRelationPort({
    getEntityRelations: async () => ({ ok: true })
  }, {
    listRelationFeedback: async (options) => [{ id: "feedback_1", ...options }],
    upsertRelationFeedback: async (feedback) => {
      saved.push(feedback);
      return { ok: true, feedback };
    }
  });

  const listed = await port.listFeedback({ ownerRefId: "entry_1" });
  const recorded = await port.recordFeedback({
    relationId: "relation_1",
    ownerRefType: "wiki_entry",
    ownerRefId: "entry_1",
    decision: "confirm",
    actor: "admin"
  });

  assert.equal(listed[0].ownerRefId, "entry_1");
  assert.equal(recorded.ok, true);
  assert.equal(saved[0].relationId, "relation_1");
  assert.equal(typeof port.getEntityRelations, "function");
});

test("Retrieval search-index port owns Entry and source cleanup mapping", async () => {
  const calls = [];
  const port = createRetrievalSearchIndexPort({
    isEnabled: () => true,
    deleteBySourceIds: async (sourceIds) => {
      calls.push(["entry", sourceIds]);
      return { ok: true };
    },
    deleteBySourceIdsIfUnreferenced: async (sourceIds) => {
      calls.push(["sources", sourceIds]);
      return { ok: true };
    }
  });

  await port.invalidateEntry("entry_1");
  await port.deleteSourcesIfUnreferenced(["source_1"]);

  assert.deepEqual(calls, [
    ["entry", ["wiki-entry:entry_1"]],
    ["sources", ["source_1"]]
  ]);
});

test("Retrieval search-index port skips Entry invalidation when vectors are disabled", async () => {
  const port = createRetrievalSearchIndexPort({ isEnabled: () => false });
  const result = await port.invalidateEntry("entry_1");

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});

test("Retrieval Wiki search port preserves text search behavior", async () => {
  const port = createRetrievalWikiSearchPort({
    postgresWikiStore: {
      searchEntriesByText: async () => [{ id: "entry_1", title: "示例公司", type: "公司" }]
    }
  });
  const result = await port.searchWikiEntries({ query: "示例公司", limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(result.results[0].entryId, "entry_1");
});
