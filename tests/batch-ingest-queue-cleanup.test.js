const assert = require("node:assert/strict");
const test = require("node:test");
const {
  collectDiscardedItemSourceIds,
  collectLinkedSourceIds,
  createBatchIngestQueue,

} = require("../ingest/batch-ingest-queue.js");
const { createBatchIngestVectorCleanupService } = require("../ingest/batch-ingest-vector-cleanup-service.js");
const { createPostgresBatchIngestQueueStore } = require("../storage/jobs/batch-ingest-queue-store.js");
test("batch ingest queue cleans vectors when item is discarded", async () => {
  const queries = [];
  const auditEvents = [];
  const deletedSourceIds = [];
  const deletedCompanies = [];
  let claimed = false;
  const postgresWikiStore = {
    isEnabled: () => true,
    query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [] };
    },
    withClient: async (callback) => callback({
      query: async (sql) => {
        if (/RETURNING \*/.test(sql) && !claimed) {
          claimed = true;
          return {
            rows: [{
              id: "item1",
              batch_id: "batch1",
              company_name: "纵维立方Anycubic",
              status: "running",
              uploader: "tester",
              channel: "网页上传",
              payload: { companyName: "纵维立方Anycubic" },
              result: {},
              progress: {},
              progress_events: [{ sourceId: "src_discarded" }],
              error: "",
              attempts: 1
            }]
          };
        }
        return { rows: [] };
      }
    }),
    readSourceIdsLinkedToEntriesOrDrafts: async () => ["src_kept"]
  };
  const vectorStore = {
    isEnabled: () => true,
    deleteBySourceIdsIfUnreferenced: async (sourceIds) => {
      deletedSourceIds.push(sourceIds);
      return { ok: true, deletedDocuments: sourceIds.length };
    },
    deleteUnlinkedCompanySources: async (companyName, linkedSourceIds) => {
      deletedCompanies.push({ companyName, linkedSourceIds });
      return { ok: true, deletedDocuments: 1 };
    }
  };
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    ingestService: {
      ingestMaterials: async () => {
        throw new Error("空白入库");
      }
    },
    vectorCleanupService: createBatchIngestVectorCleanupService({ vectorStore, postgresWikiStore }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    id: (prefix) => `${prefix}_1`
  });

  await queue.start();
  for (let index = 0; index < 20; index += 1) {
    if (auditEvents.some((event) => event.type === "batch_ingest.item.discarded")) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await queue.stop();

  assert.deepEqual(deletedSourceIds, [["src_discarded"]]);
  assert.deepEqual(deletedCompanies, [{ companyName: "纵维立方Anycubic", linkedSourceIds: ["src_kept"] }]);
  const discarded = auditEvents.find((event) => event.type === "batch_ingest.item.discarded");
  assert.ok(discarded?.detail?.vectorDelete);
});

test("batch ingest vector cleanup collectors normalize source ids", () => {
  assert.deepEqual(collectDiscardedItemSourceIds({
    result: { sourceId: "src_1", sourceIds: ["src_2"] },
    payload: { sourceIds: ["src_2"], materials: [{ sourceId: "src_3" }] },
    progressEvents: [{ sourceId: "src_4" }]
  }), ["src_1", "src_2", "src_3", "src_4"]);
  assert.deepEqual(collectLinkedSourceIds({
    entries: [{ sourceIds: ["src_keep"] }],
    drafts: [{ sourceIds: ["src_draft", "src_keep"] }]
  }), ["src_keep", "src_draft"]);
});
