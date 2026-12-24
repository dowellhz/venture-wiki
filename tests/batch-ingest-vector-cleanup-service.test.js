"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createBatchIngestVectorCleanupService,
  collectDiscardedItemSourceIds,
  collectLinkedSourceIds
} = require("../ingest/batch-ingest-vector-cleanup-service.js");

test("batch vector cleanup collectors normalize every source id location", () => {
  assert.deepEqual(collectDiscardedItemSourceIds({
    result: { sourceId: " a ", sourceIds: ["b", ""] },
    payload: { sourceId: "c", sourceIds: ["a"], materials: [{ sourceId: "d" }, null] },
    progressEvents: [{ sourceId: "e" }, {}]
  }), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(collectDiscardedItemSourceIds(), []);
  assert.deepEqual(collectLinkedSourceIds({
    entries: [{ sourceIds: ["a", " b "] }, null],
    drafts: [{ sourceIds: ["b", "c"] }, {}]
  }), ["a", "b", "c"]);
  assert.deepEqual(collectLinkedSourceIds(), []);
});

test("batch vector cleanup covers disabled and unavailable delete APIs", async () => {
  let service = createBatchIngestVectorCleanupService();
  assert.deepEqual(await service.cleanupDiscardedItemVectors(), { skipped: true, reason: "postgres-disabled" });
  service = createBatchIngestVectorCleanupService({ vectorStore: { isEnabled: () => true } });
  assert.deepEqual(await service.cleanupDiscardedItemVectors({ payload: { sourceId: "s1" } }), { skipped: true, reason: "delete-api-unavailable" });
});

test("batch vector cleanup deletes explicit and unlinked sources through repository paths", async () => {
  const calls = [];
  let service = createBatchIngestVectorCleanupService({
    vectorStore: {
      isEnabled: () => true,
      deleteBySourceIdsIfUnreferenced: async (ids) => { calls.push(["ids", ids]); return { deleted: ids.length }; },
      deleteUnlinkedCompanySources: async (name, ids) => { calls.push(["unlinked", name, ids]); return { deleted: 1 }; }
    },
    postgresWikiStore: { isEnabled: () => true },
    wikiRepositoryV2: { sources: { listLinkedIds: async () => ["linked"] } }
  });
  const result = await service.cleanupDiscardedItemVectors({ companyName: "Acme", payload: { sourceIds: ["s1"] } });
  assert.equal(result.bySourceIds.deleted, 1);
  assert.equal(result.unlinkedCompanySources.deleted, 1);
  assert.deepEqual(calls[1], ["unlinked", "Acme", ["linked"]]);

  service = createBatchIngestVectorCleanupService({
    vectorStore: { isEnabled: () => true, deleteUnlinkedCompanySources: async (name, ids) => ({ name, ids }) },
    postgresWikiStore: { readSourceIdsLinkedToEntriesOrDrafts: async () => ["fallback"] }
  });
  const fallback = await service.cleanupDiscardedItemVectors({ payload: { companyName: "Beta" } });
  assert.deepEqual(fallback.unlinkedCompanySources, { name: "Beta", ids: ["fallback"] });

  service = createBatchIngestVectorCleanupService({
    vectorStore: { isEnabled: () => true, deleteUnlinkedCompanySources: async () => { throw new Error("should not run"); } }
  });
  assert.deepEqual(await service.cleanupDiscardedItemVectors({}), { skipped: true, reason: "delete-api-unavailable" });
});
