"use strict";

const {
  storedEmbeddingPredicate
} = require("../postgres-vector-embedding-sql.js");

function createPostgresEntrySearchIndexBackfillRepository({
  postgresWikiStore
} = {}) {
  async function listMissingIndexEntries({
    entryIds = [],
    entryType = "",
    limit = 5
  } = {}) {
    const ids = uniqueStrings(entryIds);
    const result = await postgresWikiStore.query(`
      SELECT
        entry.id AS entry_id,
        entry.title,
        entry.entry_type,
        entry.updated_at,
        entry.content_hash
      FROM wiki_entries entry
      WHERE entry.status = '已发布'
        AND ($2 = '' OR entry.entry_type = $2)
        AND (cardinality($3::text[]) = 0 OR entry.id = ANY($3::text[]))
        AND NOT EXISTS (
          SELECT 1
          FROM wiki_chunks chunk
          WHERE chunk.metadata->>'resourceType' = 'wiki-entry'
            AND chunk.metadata->>'entryId' = entry.id
            AND ${storedEmbeddingPredicate("chunk")}
        )
      ORDER BY entry.updated_at DESC NULLS LAST, entry.id
      LIMIT $1
    `, [safeLimit(limit), String(entryType || "").trim(), ids]);
    return (result.rows || []).map(mapMissingIndexEntry);
  }

  return { listMissingIndexEntries };
}

function mapMissingIndexEntry(row = {}) {
  return {
    entryId: String(row.entry_id || "").trim(),
    title: String(row.title || "").trim(),
    entryType: String(row.entry_type || "").trim(),
    updatedAt: row.updated_at || null,
    contentHash: String(row.content_hash || "").trim()
  };
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 5), 20));
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

module.exports = {
  createPostgresEntrySearchIndexBackfillRepository,
  mapMissingIndexEntry,
  safeLimit
};
