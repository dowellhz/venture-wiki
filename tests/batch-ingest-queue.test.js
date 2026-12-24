const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createBatchIngestQueue,
  classifyBatchIngestError,
  normalizeCompanyNames,
  summarizeBatchStatus,
  summarizeItems
} = require("../ingest/batch-ingest-queue.js");
const { createBatchIngestEntryVersionService } = require("../ingest/batch-ingest-entry-version-service.js");
const { createPostgresBatchIngestQueueStore } = require("../storage/jobs/batch-ingest-queue-store.js");

test("batch ingest normalizes company names from mixed separators", () => {
  assert.deepEqual(
    normalizeCompanyNames("月之暗面, 阶跃星辰\n月之暗面、百川智能；MiniMax"),
    ["月之暗面", "阶跃星辰", "百川智能", "MiniMax"]
  );
});

test("batch ingest summarizes active and completed batches", () => {
  const running = [
    { status: "succeeded" },
    { status: "running" },
    { status: "pending" },
    { status: "discarded" }
  ];
  assert.equal(summarizeBatchStatus(running), "running");
  assert.deepEqual(summarizeItems(running), {
    total: 4,
    pending: 1,
    running: 1,
    succeeded: 1,
    failed: 1
  });
  assert.equal(summarizeBatchStatus([{ status: "succeeded" }, { status: "discarded" }]), "completed_with_errors");
});

test("batch ingest classifies transient errors as retryable", () => {
  assert.equal(classifyBatchIngestError(new Error("502 Bad Gateway")).retryable, true);
  assert.equal(classifyBatchIngestError(new Error("fetch failed: ECONNRESET")).retryable, true);
  assert.equal(classifyBatchIngestError(new Error("空白入库")).retryable, false);
});

test("batch ingest queue resets interrupted running items on startup", async () => {
  const queries = [];
  const postgresWikiStore = {
    isEnabled: () => true,
    query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [] };
    },
    withClient: async () => null
  };
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    ingestService: {},
    id: (prefix) => `${prefix}_1`
  });

  await queue.resetInterruptedItems();

  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /UPDATE wiki_batch_ingest_items/);
  assert.match(queries[0].sql, /WHERE status = 'running'/);
  assert.match(queries[0].sql, /status = 'pending'/);
});

test("batch ingest recent runs use a bounded indexed window and preserve discard metrics", async () => {
  const queries = [];
  const store = createPostgresBatchIngestQueueStore({
    postgresWikiStore: {
      query: async (sql, params) => {
        queries.push({ sql, params });
        return {
          rows: [{
            batch_id: "batch_1",
            created_at: new Date("2026-07-31T08:00:00.000Z"),
            updated_at: new Date("2026-07-31T09:00:00.000Z"),
            total: 3,
            pending: 0,
            running: 0,
            succeeded: 1,
            failed: 1,
            discarded: 1
          }]
        };
      }
    }
  });

  const result = await store.listRecentBatches(200);

  assert.deepEqual(queries[0].params, [50, 90]);
  assert.match(queries[0].sql, /WITH selected_batches AS/);
  assert.match(queries[0].sql, /updated_at >= now\(\) - \(\$2::int \* interval '1 day'\)/);
  assert.match(queries[0].sql, /status IN \('pending', 'running'\)/);
  assert.deepEqual(result[0].metrics, {
    total: 3,
    pending: 0,
    running: 0,
    succeeded: 1,
    failed: 1,
    discarded: 1
  });
});

test("batch ingest queue can submit through injected queue store", async () => {
  const inserted = [];
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: {
      isEnabled: () => true,
      insertItem: async (item) => inserted.push(item),
      claimNextItem: async () => null
    },
    postgresWikiStore: {
      isEnabled: () => true,
      query: async () => {
        throw new Error("queue should not query postgres directly");
      },
      withClient: async () => {
        throw new Error("queue should not claim through postgres directly");
      }
    },
    ingestService: {},
    id: (prefix) => `${prefix}_${inserted.length + 1}`,
    now: () => "2026-06-26T00:00:00.000Z"
  });

  const result = await queue.submitBatch({ companyNames: "月之暗面,阶跃星辰", uploader: "tester" });

  assert.equal(result.ok, true);
  assert.equal(inserted.length, 2);
  assert.deepEqual(inserted.map((item) => item.companyName), ["月之暗面", "阶跃星辰"]);
  assert.equal(inserted[0].payload.jobId, inserted[0].id);
});

test("batch ingest queue requeues aborted item instead of discarding it", async () => {
  const queries = [];
  let claimed = false;
  const abortError = new Error("任务已终止");
  abortError.name = "AbortError";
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
              company_name: "曦望Sunrise",
              status: "running",
              uploader: "tester",
              channel: "网页上传",
              payload: { companyName: "曦望Sunrise" },
              result: {},
              progress: {},
              progress_events: [],
              error: "",
              attempts: 1
            }]
          };
        }
        return { rows: [] };
      }
    })
  };
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    ingestService: {
      ingestMaterials: async () => {
        throw abortError;
      }
    },
    id: (prefix) => `${prefix}_1`
  });

  await queue.start();
  for (let index = 0; index < 20; index += 1) {
    if (queries.some((item) => /服务重启或停止中断/.test(String(item.params?.[1] || "")))) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await queue.stop();

  const requeue = queries.find((item) => /status = 'pending'/.test(item.sql) && /服务重启或停止中断/.test(String(item.params?.[1] || "")));
  assert.ok(requeue);
  assert.equal(queries.some((item) => /status = 'discarded'/.test(item.sql)), false);
});

test("batch ingest queue requeues stale state write instead of discarding it", async () => {
  const queries = [];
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
              company_name: "质变科技",
              status: "running",
              uploader: "tester",
              channel: "网页上传",
              payload: { companyName: "质变科技" },
              result: {},
              progress: {},
              progress_events: [{ sourceId: "src_stale" }],
              error: "",
              attempts: 1
            }]
          };
        }
        return { rows: [] };
      }
    })
  };
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    ingestService: {
      ingestMaterials: async () => {
        throw new Error("State changed during long-running task; refusing stale content overwrite.");
      }
    },
    vectorStore: {
      isEnabled: () => true,
      deleteBySourceIdsIfUnreferenced: async () => {
        throw new Error("stale retry must not delete vectors");
      },
      deleteUnlinkedCompanySources: async () => {
        throw new Error("stale retry must not delete vectors");
      }
    },
    id: (prefix) => `${prefix}_1`
  });

  await queue.start();
  for (let index = 0; index < 20; index += 1) {
    if (queries.some((item) => /状态并发更新/.test(String(item.params?.[1] || "")))) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await queue.stop();

  const requeue = queries.find((item) => /status = 'pending'/.test(item.sql) && /状态并发更新/.test(String(item.params?.[1] || "")));
  assert.ok(requeue);
  assert.equal(queries.some((item) => /status = 'discarded'/.test(item.sql)), false);
});

test("batch ingest queue records entry version after successful ingest", async () => {
  const queries = [];
  const auditEvents = [];
  const versionPointers = [];
  let claimed = false;
  const entry = {
    id: "entry_batch_success",
    title: "批量成功公司",
    type: "公司",
    summary: "批量入库结果",
    sourceIds: ["src_batch"]
  };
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
              company_name: "批量成功公司",
              status: "running",
              uploader: "tester",
              channel: "网页上传",
              payload: { companyName: "批量成功公司" },
              result: {},
              progress: {},
              progress_events: [],
              error: "",
              attempts: 1
            }]
          };
        }
        return { rows: [] };
      }
    }),
    readEntryById: async (entryId) => {
      void entryId;
      throw new Error("store readEntryById should not be called");
    },
    writeEntryRecord: async () => {
      throw new Error("writeEntryRecord should not be called");
    },
    recordEntryVersion: async () => {
      throw new Error("recordEntryVersion should not be called");
    },
    recordEntryVersionAndUpdatePointer: async ({ entry: versionEntry, actor, reason, source }) => {
      void versionEntry; void actor; void reason; void source;
      throw new Error("store recordEntryVersionAndUpdatePointer should not be called");
    }
  };
  const wikiRepositoryV2 = {
    entries: {
      getById: async (entryId) => {
        assert.equal(entryId, entry.id);
        return { ...entry, sourceIds: [...entry.sourceIds] };
      },
      recordVersionAndUpdatePointer: async ({ entry: versionEntry, actor, reason, source }) => {
        assert.equal(versionEntry.id, entry.id);
        assert.equal(actor, "tester");
        assert.equal(reason, "批量入库更新条目");
        assert.equal(source, "batch_ingest");
        versionPointers.push({ entryId: versionEntry.id, versionId: "version_batch_001", versionNo: 3 });
        return { ok: true, id: "version_batch_001", versionNo: 3 };
      }
    }
  };
  const queue = createBatchIngestQueue({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    entryVersionService: createBatchIngestEntryVersionService({ postgresWikiStore, wikiRepositoryV2, appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }) }),
    ingestService: {
      ingestMaterials: async () => ({ ok: true, entryId: entry.id, entryTitle: entry.title, updatedExisting: true })
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    id: (prefix) => `${prefix}_1`
  });

  await queue.start();
  for (let index = 0; index < 20; index += 1) {
    if (auditEvents.some((event) => event.type === "batch_ingest.item.succeeded")) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await queue.stop();

  assert.deepEqual(versionPointers[0], { entryId: entry.id, versionId: "version_batch_001", versionNo: 3 });
  const succeeded = auditEvents.find((event) => event.type === "batch_ingest.item.succeeded");
  assert.equal(succeeded.detail.versionId, "version_batch_001");
  assert.equal(succeeded.detail.versionNo, 3);
});
