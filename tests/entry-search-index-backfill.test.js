"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntrySearchIndexBackfillService
} = require("../entry/entry-search-index-backfill-service.js");
const {
  parseArgs,
  runBackfill
} = require("../scripts/backfill-entry-search-index.js");
const {
  createPostgresEntrySearchIndexBackfillRepository
} = require("../storage/postgres/entry-search/postgres-entry-search-index-backfill-repository.js");

test("entry search index backfill defaults to a bounded dry run", () => {
  assert.deepEqual(parseArgs([]), {
    execute: false,
    entryIds: [],
    entryType: "",
    limit: 5,
    expectedCommit: ""
  });
  assert.deepEqual(parseArgs([
    "--execute",
    "--entry-id", "entry_1",
    "--entry-id", "entry_1",
    "--entry-type", "行业",
    "--limit", "99",
    "--expected-commit", "a".repeat(40)
  ]), {
    execute: true,
    entryIds: ["entry_1"],
    entryType: "行业",
    limit: 20,
    expectedCommit: "a".repeat(40)
  });
});

test("entry search index backfill dry run does not enqueue jobs", async () => {
  let queued = 0;
  const service = createEntrySearchIndexBackfillService({
    repository: {
      listMissingIndexEntries: async () => [{
        entryId: "entry_1",
        title: "行业报告"
      }]
    },
    enqueuePersistedJob: async () => {
      queued += 1;
      return { ok: true };
    }
  });

  const result = await runBackfill({
    service,
    options: { execute: false, limit: 5 },
    output: () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(result.candidateCount, 1);
  assert.equal(queued, 0);
});

test("entry search index backfill queues revision-stable existing jobs", async () => {
  const queued = [];
  const service = createEntrySearchIndexBackfillService({
    repository: {
      listMissingIndexEntries: async () => [{
        entryId: "entry_1",
        title: "行业报告"
      }]
    },
    readEntryById: async () => ({
      id: "entry_1",
      title: "行业报告",
      type: "行业",
      status: "已发布",
      sections: { 摘要: "内容" }
    }),
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push({ jobId, metadata });
      return { ok: true, queued: true };
    }
  });

  const result = await service.run({ execute: true, limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(result.queued, 1);
  assert.equal(queued[0].metadata.type, "entry-search-index");
  assert.equal(queued[0].metadata.payload.entryId, "entry_1");
  assert.match(queued[0].jobId, /^job_entry_search_index_entry_1_/);
});

test("entry search index repository selects only published entries missing embeddings", async () => {
  const calls = [];
  const repository = createPostgresEntrySearchIndexBackfillRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return {
          rows: [{
            entry_id: "entry_1",
            title: "行业报告",
            entry_type: "行业",
            updated_at: "2026-07-31T00:00:00.000Z",
            content_hash: "hash_1"
          }]
        };
      }
    }
  });

  const entries = await repository.listMissingIndexEntries({
    entryIds: ["entry_1", "entry_1"],
    entryType: "行业",
    limit: 99
  });

  assert.equal(calls[0].sql.includes("entry.status = '已发布'"), true);
  assert.equal(calls[0].sql.includes("chunk.embedding IS NOT NULL"), true);
  assert.equal(calls[0].sql.includes("jsonb_array_length(chunk.embedding_json) = chunk.embedding_dim"), true);
  assert.equal(calls[0].sql.includes("NOT EXISTS"), true);
  assert.deepEqual(calls[0].params, [20, "行业", ["entry_1"]]);
  assert.deepEqual(entries, [{
    entryId: "entry_1",
    title: "行业报告",
    entryType: "行业",
    updatedAt: "2026-07-31T00:00:00.000Z",
    contentHash: "hash_1"
  }]);
});
