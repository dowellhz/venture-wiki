"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  comparableEmbeddingExpression,
  storedEmbeddingPredicate
} = require("../storage/postgres/postgres-vector-embedding-sql.js");

test("stored embedding predicate accepts pgvector or dimension-valid JSON vectors", () => {
  const sql = storedEmbeddingPredicate("chunk");

  assert.match(sql, /chunk\.embedding IS NOT NULL/);
  assert.match(sql, /jsonb_typeof\(chunk\.embedding_json\) = 'array'/);
  assert.match(sql, /jsonb_array_length\(chunk\.embedding_json\) = chunk\.embedding_dim/);
});

test("comparable embedding expression normalizes either storage representation to pgvector", () => {
  const sql = comparableEmbeddingExpression("owner_chunk");

  assert.match(sql, /owner_chunk\.embedding::text/);
  assert.match(sql, /owner_chunk\.embedding_json::text/);
  assert.match(sql, /::vector$/);
});

test("vector SQL helpers reject unsafe aliases", () => {
  assert.throws(() => storedEmbeddingPredicate("chunk; DROP TABLE wiki_chunks"), /Invalid SQL identifier/);
  assert.throws(() => comparableEmbeddingExpression("chunk.other"), /Invalid SQL identifier/);
});
