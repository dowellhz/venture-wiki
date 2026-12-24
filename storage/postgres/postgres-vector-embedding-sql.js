"use strict";

function storedEmbeddingPredicate(alias = "chunk") {
  const tableAlias = safeSqlIdentifier(alias);
  return `(
    ${tableAlias}.embedding IS NOT NULL
    OR (
      COALESCE(${tableAlias}.embedding_dim, 0) > 0
      AND jsonb_typeof(${tableAlias}.embedding_json) = 'array'
      AND jsonb_array_length(${tableAlias}.embedding_json) = ${tableAlias}.embedding_dim
    )
  )`;
}

function comparableEmbeddingExpression(alias = "chunk") {
  const tableAlias = safeSqlIdentifier(alias);
  return `COALESCE(
    ${tableAlias}.embedding::text,
    ${tableAlias}.embedding_json::text
  )::vector`;
}

function safeSqlIdentifier(value) {
  const identifier = String(value || "").trim();
  if (!/^[a-z_][a-z0-9_]*$/i.test(identifier)) {
    throw new TypeError("Invalid SQL identifier");
  }
  return identifier;
}

module.exports = {
  comparableEmbeddingExpression,
  storedEmbeddingPredicate
};
