"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresContentConnectionCanaryRepository
} = require("../storage/postgres/content-relation/postgres-content-connection-canary-repository.js");

test("canary repository selects recent and isolated published industry reports", async () => {
  const calls = [];
  const repository = createPostgresContentConnectionCanaryRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return {
          rows: [{
            entry_id: "industry_1",
            title: "AI 行业报告",
            entry_type: "行业",
            updated_at: "2026-07-31T00:00:00.000Z",
            content_hash: "hash_1",
            recent: true,
            content_isolated: true,
            search_index_ready: true
          }]
        };
      }
    }
  });

  const entries = await repository.listContentConnectionCanaryEntries({
    limit: 999,
    recentDays: 999,
    projectorKey: "content_connection_planner_v1",
    scope: "paper"
  });

  assert.equal(calls[0].sql.includes("entry.status = '已发布'"), true);
  assert.equal(calls[0].sql.includes("entry.entry_type = '行业'"), true);
  assert.equal(calls[0].sql.includes("assertion.projector_key = $3"), true);
  assert.equal(calls[0].sql.includes("chunk.embedding IS NOT NULL"), true);
  assert.equal(calls[0].sql.includes("jsonb_array_length(chunk.embedding_json) = chunk.embedding_dim"), true);
  assert.equal(calls[0].sql.includes("run.source_revision = entry.content_hash"), true);
  assert.equal(calls[0].sql.includes("WHERE NOT planner_current"), true);
  assert.deepEqual(calls[0].params, [20, 365, "content_connection_planner_v1", "paper"]);
  assert.equal(calls[0].sql.includes("research_template = 'paper_analysis'"), true);
  assert.deepEqual(entries, [{
    entryId: "industry_1",
    title: "AI 行业报告",
    entryType: "行业",
    updatedAt: "2026-07-31T00:00:00.000Z",
    sourceRevision: "hash_1",
    recent: true,
    contentIsolated: true,
    searchIndexReady: true,
    selectionReasons: ["recent", "content_isolated"]
  }]);
});
