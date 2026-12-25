"use strict";

const { Result } = require("../../shared/result.js");
const { BasePostgresStore } = require("./base-postgres-template.js");

function createPostgresSourceStore({
  query,
  stableHash,
  dateOrNull = defaultDateOrNull
} = {}) {
  const baseStore = new BasePostgresStore({ query, tableName: "wiki_sources_core" });

  async function readSourcesByIds(sourceIds = [], options = {}) {
    const titlesOnly = options.projection === "title" && options.includeRevision !== true;
    if (!titlesOnly && options.includeRevision !== true) return baseStore.readJsonByIds(sourceIds);
    const ids = [...new Set((sourceIds || []).map((value) => String(value || "").trim()).filter(Boolean))];
    if (!ids.length) return [];
    if (titlesOnly) {
      const result = await query("SELECT id, title FROM wiki_sources_core WHERE id = ANY($1::text[])", [ids]);
      return result.rows || [];
    }
    const result = await query("SELECT data, content_hash FROM wiki_sources_core WHERE id = ANY($1::text[])", [ids]);
    return (result.rows || []).map((row) => hydrateSource(row, options)).filter(Boolean);
  }

  async function readSourceById(sourceId, options = {}) {
    const row = await baseStore.readJsonRecordById(sourceId, ["content_hash"]);
    return hydrateSource(row, options);
  }

  async function readActiveSourcesByFingerprints(sourceFingerprints = [], targetType = "公司") {
    const fingerprints = uniqueStrings(sourceFingerprints);
    const entryType = String(targetType || "").trim();
    if (!fingerprints.length || !entryType) return [];
    const result = await query(`
      SELECT source.data
      FROM wiki_sources_core source
      WHERE source.data->>'sourceFingerprint' = ANY($1::text[])
        AND (
          EXISTS (
            SELECT 1
            FROM wiki_entries entry,
                 jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(entry.data->'sourceIds') = 'array'
                     THEN entry.data->'sourceIds'
                     ELSE '[]'::jsonb
                   END
                 ) AS source_id(value)
            WHERE entry.entry_type = $2
              AND source_id.value = source.id
          )
          OR EXISTS (
            SELECT 1
            FROM wiki_drafts draft,
                 jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(draft.data->'sourceIds') = 'array'
                     THEN draft.data->'sourceIds'
                     ELSE '[]'::jsonb
                   END
                 ) AS source_id(value)
            WHERE draft.draft_type = $2
              AND source_id.value = source.id
          )
        )
      ORDER BY source.created_at DESC NULLS LAST, source.id
    `, [fingerprints, entryType]);
    return (result?.rows || []).map((row) => ({
      ...(row.data || {}),
      ingestActiveUsageTypes: [entryType]
    })).filter((source) => source.id);
  }

  async function writeSourceRecord(source = {}) {
    if (!source?.id) return Result.fail("source required");
    await upsertSourceWithClient({ query, stableHash, dateOrNull }, source);
    return { ok: true, sourceId: source.id };
  }

  async function countEntriesBySourceId(sourceId) {
    const id = String(sourceId || "").trim();
    if (!id) return 0;
    const result = await query(`
      SELECT COUNT(*)::int AS total
      FROM wiki_entries
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'sourceIds') = 'array' THEN data->'sourceIds' ELSE '[]'::jsonb END) AS source_id(value)
        WHERE source_id.value = $1
      )
    `, [id]);
    return Number(result?.rows?.[0]?.total || 0);
  }

  async function readSourceIdsLinkedToEntriesOrDrafts() {
    const [entryRows, draftRows] = await Promise.all([
      query(`
        SELECT DISTINCT source_id.value AS source_id
        FROM wiki_entries,
             jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'sourceIds') = 'array' THEN data->'sourceIds' ELSE '[]'::jsonb END) AS source_id(value)
      `),
      query(`
        SELECT DISTINCT source_id.value AS source_id
        FROM wiki_drafts,
             jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'sourceIds') = 'array' THEN data->'sourceIds' ELSE '[]'::jsonb END) AS source_id(value)
      `)
    ]);
    return Array.from(new Set([
      ...(entryRows?.rows || []).map((row) => row.source_id),
      ...(draftRows?.rows || []).map((row) => row.source_id)
    ].map((id) => String(id || "").trim()).filter(Boolean)));
  }

  return {
    readSourcesByIds,
    readSourceById,
    readActiveSourcesByFingerprints,
    writeSourceRecord,
    countEntriesBySourceId,
    readSourceIdsLinkedToEntriesOrDrafts
  };
}

function hydrateSource(row, options = {}) {
  if (!row?.data) return null;
  return options.includeRevision === true
    ? { ...row.data, sourceRevision: String(row.content_hash || "") }
    : row.data;
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

async function upsertSourceWithClient(client, source = {}, options = {}) {
  if (!source?.id) return;
  const stableHash = options.stableHash || client.stableHash;
  const dateOrNull = options.dateOrNull || client.dateOrNull || defaultDateOrNull;
  await client.query(`
    INSERT INTO wiki_sources_core (id, title, source_type, uploader, channel, created_at, content_hash, data)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      source_type = EXCLUDED.source_type,
      uploader = EXCLUDED.uploader,
      channel = EXCLUDED.channel,
      created_at = EXCLUDED.created_at,
      content_hash = EXCLUDED.content_hash,
      data = EXCLUDED.data,
      synced_at = now()
  `, [
    String(source.id),
    source.title || "",
    source.type || source.sourceType || "",
    source.uploader || "",
    source.channel || "",
    dateOrNull(source.createdAt),
    stableHash(source),
    JSON.stringify(source || {})
  ]);
}

function defaultDateOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

module.exports = {
  createPostgresSourceStore,
  upsertSourceWithClient
};
