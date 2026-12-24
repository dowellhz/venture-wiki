"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  readDiverseFallbackCandidates
} = require("../storage/postgres/postgres-vector-store.js");

test("vector fallback samples matching dimensions across companies", async () => {
  const calls = [];
  const pool = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  };

  await readDiverseFallbackCandidates(pool, {
    embeddingModel: "test:revision-v1",
    embeddingDim: 4096,
    limit: 16
  });

  assert.match(calls[0].sql, /embedding_model = \$6/);
  assert.match(calls[0].sql, /ROW_NUMBER\(\) OVER/);
  assert.match(calls[0].sql, /COALESCE\(NULLIF\(company_name, ''\), document_id\)/);
  assert.match(calls[0].sql, /embedding_dim = \$3/);
  assert.doesNotMatch(calls[0].sql, /ORDER BY created_at DESC\s+LIMIT \$3/);
  assert.deepEqual(calls[0].params, ["", null, 4096, 1, 640, "test:revision-v1"]);
});

test("vector fallback keeps more chunks when search is company scoped", async () => {
  let params;
  const pool = {
    query: async (_sql, values) => {
      params = values;
      return { rows: [] };
    }
  };

  await readDiverseFallbackCandidates(pool, {
    companyName: "无尽方舟",
    sourceIds: ["source_1"],
    embeddingModel: "test:revision-v1",
    embeddingDim: 256,
    limit: 8
  });

  assert.deepEqual(params, ["无尽方舟", ["source_1"], 256, 8, 64, "test:revision-v1"]);
});


test("vector search requires identity before touching storage", async () => {
  const { createPostgresVectorStore } = require("../storage/postgres/postgres-vector-store.js");
  const store = createPostgresVectorStore({ databaseUrl: "mock", createPool: () => assert.fail("no query without identity") });
  await assert.rejects(store.search({ queryEmbedding: [1, 0] }), /requires embedding model identity/);
  await assert.rejects(readDiverseFallbackCandidates({ query: () => assert.fail("no fallback bypass") }, { embeddingDim: 2 }), /requires embedding model identity/);
});

test("pgvector and JSON searches both constrain the producing model revision", async () => {
  const { createPostgresVectorStore } = require("../storage/postgres/postgres-vector-store.js");
  const calls = [];
  const store = createPostgresVectorStore({ databaseUrl: "mock",
    createPool: () => ({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } }),
    createSchemaReadinessService: () => ({ check: async () => ({ ok: true }) })
  });
  for (const dimensions of [1024, 2]) {
    await store.search({ queryEmbedding: Array(dimensions).fill(0.1), embeddingModel: "model:revision-v2" });
  }
  assert.match(calls[0].sql, /embedding_model = \$5/);
  assert.equal(calls[0].params[4], "model:revision-v2");
  assert.match(calls[1].sql, /embedding_model = \$6/);
  assert.equal(calls[1].params[5], "model:revision-v2");
});
