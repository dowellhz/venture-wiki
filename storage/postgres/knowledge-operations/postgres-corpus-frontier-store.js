"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresCorpusFrontierStore({ query } = {}) {
  async function readCorpusFrontierCursor(cursorKey = "corpusFrontierCursorV1") {
    const result = await query(`
      SELECT changed_at::text AS changed_at, change_type, change_id, entry_id
      FROM wiki_corpus_frontier_cursors
      WHERE cursor_key = $1
      LIMIT 1
    `, [String(cursorKey)]);
    const row = result?.rows?.[0];
    return row ? mapCorpusFrontierCursorRow(row) : {};
  }

  async function writeCorpusFrontierCursor(cursorKey = "corpusFrontierCursorV1", cursor = {}) {
    const result = await query(`
      INSERT INTO wiki_corpus_frontier_cursors (
        cursor_key, changed_at, change_type, change_id, entry_id, updated_at
      )
      VALUES ($1, $2::timestamptz, $3, $4, $5, now())
      ON CONFLICT (cursor_key) DO UPDATE SET
        changed_at = EXCLUDED.changed_at,
        change_type = EXCLUDED.change_type,
        change_id = EXCLUDED.change_id,
        entry_id = EXCLUDED.entry_id,
        updated_at = now()
      WHERE (
        wiki_corpus_frontier_cursors.changed_at,
        wiki_corpus_frontier_cursors.change_type,
        wiki_corpus_frontier_cursors.change_id,
        wiki_corpus_frontier_cursors.entry_id
      ) < (EXCLUDED.changed_at, EXCLUDED.change_type, EXCLUDED.change_id, EXCLUDED.entry_id)
      RETURNING cursor_key
    `, [
      String(cursorKey),
      cursor.changedAt || "1970-01-01T00:00:00.000Z",
      cursor.changeType || "",
      cursor.changeId || "",
      cursor.entryId || ""
    ]);
    return Result.ok({ advanced: Boolean(result?.rows?.length) });
  }

  async function readCorpusFrontierBatch({ cursor = {}, limit = 25 } = {}) {
    const result = await query(`
      WITH corpus_changes AS (
        SELECT entry.updated_at AS changed_at,
               'entry'::text AS change_type,
               entry.id AS change_id,
               entry.id AS entry_id,
               entry.title AS entry_title,
               entry.content_hash AS revision
        FROM wiki_entries entry
        UNION ALL
        SELECT source.synced_at AS changed_at,
               'source'::text AS change_type,
               source.id AS change_id,
               entry.id AS entry_id,
               entry.title AS entry_title,
               concat_ws(':', entry.content_hash, source.content_hash) AS revision
        FROM wiki_entries entry
        JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(entry.data->'sourceIds') = 'array'
            THEN entry.data->'sourceIds'
            ELSE '[]'::jsonb
          END
        ) AS source_ref(value) ON true
        JOIN wiki_sources_core source ON source.id = source_ref.value
      )
      SELECT changed_at::text AS changed_at, change_type, change_id, entry_id, entry_title, revision
      FROM corpus_changes
      WHERE (changed_at, change_type, change_id, entry_id) > ($1::timestamptz, $2, $3, $4)
      ORDER BY changed_at, change_type, change_id, entry_id
      LIMIT $5
    `, [
      cursor.changedAt || "1970-01-01T00:00:00.000Z",
      cursor.changeType || "",
      cursor.changeId || "",
      cursor.entryId || "",
      Math.max(1, Math.min(500, Number(limit || 25)))
    ]);
    return Result.ok({ changes: (result?.rows || []).map(mapCorpusFrontierRow) });
  }

  return { readCorpusFrontierCursor, writeCorpusFrontierCursor, readCorpusFrontierBatch };
}

function mapCorpusFrontierCursorRow(row = {}) {
  return {
    changedAt: mapCursorTimestamp(row.changed_at, "1970-01-01T00:00:00.000Z"),
    changeType: row.change_type || "",
    changeId: row.change_id || "",
    entryId: row.entry_id || ""
  };
}

function mapCorpusFrontierRow(row = {}) {
  return {
    changedAt: mapCursorTimestamp(row.changed_at),
    changeType: row.change_type || "entry",
    changeId: row.change_id || "",
    entryId: row.entry_id || "",
    entryTitle: row.entry_title || "",
    revision: row.revision || ""
  };
}

function mapCursorTimestamp(value, fallback = "") {
  if (typeof value === "string" && value.trim()) return value.trim();
  return value ? new Date(value).toISOString() : fallback;
}

module.exports = {
  createPostgresCorpusFrontierStore,
  mapCorpusFrontierCursorRow,
  mapCorpusFrontierRow
};
