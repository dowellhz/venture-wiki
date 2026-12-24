"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresVectorDocumentRepository,
  mapChunkState
} = require("../storage/postgres/postgres-vector-document-repository.js");
const { createDerivedArtifactState } = require("../shared/derived-artifact-model.js");

test("vector document reconciliation preserves unchanged chunks and deletes stale chunks", async () => {
  const calls = [];
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ sql: String(sql), params });
      if (/DELETE FROM wiki_chunks/.test(sql)) return { rowCount: 1, rows: [] };
      return { rowCount: 1, rows: [] };
    }
  };
  const repository = createPostgresVectorDocumentRepository({
    getPool: async () => ({ ...pool, connect: async () => ({ query: pool.query, release: () => {} }) }),
    ensureSchema: async () => true,
    estimateTokens: (text) => String(text || "").length,
    vectorLiteral: (vector) => `[${vector.join(",")}]`
  });

  const result = await repository.reconcileDocument({
    document: {
      id: "doc_1", sourceId: "source_1", contentHash: "hash", metadata: { derivation: { revision: "doc-r1" } }
    },
    chunks: [
      { id: "chunk_1", preserveExisting: true },
      {
        id: "chunk_2", index: 1, content: "changed", contentHash: "chunk-hash",
        embedding: [0.1, 0.2], embeddingDim: 2, embeddingModel: "test:model",
        metadata: { derivation: { revision: "chunk-r2" } }
      }
    ]
  });

  const chunkWrites = calls.filter(({ sql }) => /INSERT INTO wiki_chunks/.test(sql));
  const staleDelete = calls.find(({ sql }) => /DELETE FROM wiki_chunks/.test(sql));
  assert.equal(result.writtenChunks, 1);
  assert.equal(result.unchangedChunks, 1);
  assert.equal(result.deletedChunks, 1);
  assert.equal(chunkWrites.length, 1);
  assert.match(chunkWrites[0].sql, /ON CONFLICT \(id\) DO UPDATE/);
  assert.deepEqual(staleDelete.params, ["doc_1", ["chunk_1", "chunk_2"]]);
});

test("vector document reconciliation rejects a stale concurrent write", async () => {
  const calls = [];
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ sql: String(sql), params });
      if (/FROM wiki_documents[\s\S]*FOR UPDATE/.test(sql)) {
        return { rows: [{ id: "doc_1", source_id: "source_1", content_hash: "newer", metadata: { derivation: { revision: "r2" } } }] };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  const repository = createPostgresVectorDocumentRepository({
    getPool: async () => ({ ...pool, connect: async () => ({ query: pool.query, release: () => {} }) }),
    ensureSchema: async () => true,
    estimateTokens: () => 1,
    vectorLiteral: () => "[]"
  });

  const result = await repository.reconcileDocument({
    document: { id: "doc_1", sourceId: "source_1", contentHash: "stale", metadata: { derivation: { revision: "r1" } } },
    chunks: [],
    expectedState: { exists: true, id: "doc_1", contentHash: "old", derivationRevision: "r0" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.conflict, true);
  assert.equal(calls.some(({ sql }) => /INSERT INTO wiki_documents/.test(sql)), false);
});

test("vector cleanup deletes only unchanged stale documents", async () => {
  const deleted = [];
  const pool = {
    query: async (sql, params = []) => {
      if (/SELECT id, source_id, content_hash, metadata[\s\S]*id = ANY/.test(sql)) {
        return { rows: [
          { id: "old_same", source_id: "source_1", content_hash: "h1", metadata: { derivation: { revision: "r1" } } },
          { id: "old_changed", source_id: "source_1", content_hash: "new", metadata: { derivation: { revision: "r2" } } }
        ] };
      }
      if (/DELETE FROM wiki_documents/.test(sql)) {
        deleted.push(...params[1]);
        return { rows: [], rowCount: params[1].length };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  const repository = createPostgresVectorDocumentRepository({
    getPool: async () => ({ ...pool, connect: async () => ({ query: pool.query, release: () => {} }) }),
    ensureSchema: async () => true
  });

  const result = await repository.deleteUnlistedDocumentsBySourceId("source_1", ["retained"], {
    deletableDocuments: [
      createDerivedArtifactState({ id: "old_same", contentHash: "h1", derivationRevision: "r1" }),
      createDerivedArtifactState({ id: "old_changed", contentHash: "old", derivationRevision: "r0" })
    ]
  });

  assert.deepEqual(deleted, ["old_same"]);
  assert.equal(result.deletedDocuments, 1);
  assert.equal(result.conflicts, 1);
});

test("vector document repository maps persisted chunk state for derivation comparison", () => {
  assert.deepEqual(mapChunkState({
    id: "chunk_1",
    document_id: "doc_1",
    content_hash: "hash",
    embedding_model: "test:model",
    embedding_dim: "3",
    metadata: { derivation: { revision: "r1" } }
  }), {
    id: "chunk_1",
    documentId: "doc_1",
    contentHash: "hash",
    embeddingModel: "test:model",
    embeddingDim: 3,
    metadata: { derivation: { revision: "r1" } }
  });
});

test("conditional source cleanup skips linked sources and deletes unreferenced sources", async () => {
  let linked = true;
  let deletes = 0;
  const pool = {
    query: async (sql) => {
      if (/SELECT EXISTS/.test(sql)) return { rows: [{ linked }] };
      if (/DELETE FROM wiki_documents/.test(sql)) {
        deletes += 1;
        return { rows: [], rowCount: 2 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  const repository = createPostgresVectorDocumentRepository({
    getPool: async () => ({ ...pool, connect: async () => ({ query: pool.query, release: () => {} }) }),
    ensureSchema: async () => true
  });

  const retained = await repository.deleteBySourceIdIfUnreferenced("source_1");
  linked = false;
  const removed = await repository.deleteBySourceIdIfUnreferenced("source_1");

  assert.equal(retained.skipped, true);
  assert.equal(retained.reason, "source-still-linked");
  assert.equal(removed.deletedDocuments, 2);
  assert.equal(deletes, 1);
});
