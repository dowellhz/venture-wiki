"use strict";

function createPostgresOperationalCleanupStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("query is required");

  async function readAuditCleanupPreview({ cutoff, maxEvents } = {}) {
    const result = await query(`
      WITH ranked AS (
        SELECT id, detail, event_at,
          ROW_NUMBER() OVER (ORDER BY event_at DESC, id DESC) AS event_rank
        FROM wiki_audit_events
      )
      SELECT COUNT(*)::int AS events,
        COALESCE(SUM(pg_column_size(detail)), 0)::bigint AS detail_bytes
      FROM ranked
      WHERE event_at < $1::timestamptz OR event_rank > $2::int
    `, [cutoff, maxEvents]);
    return result.rows?.[0] || { events: 0, detail_bytes: "0" };
  }

  async function cleanupAuditEvents({ cutoff, maxEvents } = {}) {
    const result = await query(`
      WITH ranked AS (
        SELECT id, event_at,
          ROW_NUMBER() OVER (ORDER BY event_at DESC, id DESC) AS event_rank
        FROM wiki_audit_events
      ),
      removed AS (
        DELETE FROM wiki_audit_events
        USING ranked
        WHERE wiki_audit_events.id = ranked.id
          AND (ranked.event_at < $1::timestamptz OR ranked.event_rank > $2::int)
        RETURNING wiki_audit_events.id
      )
      SELECT COUNT(*)::int AS events FROM removed
    `, [cutoff, maxEvents]);
    return { events: Number(result.rows?.[0]?.events || 0) };
  }

  async function readVectorCleanupPreview({ cutoff } = {}) {
    const result = await query(vectorCleanupTargetQuery(`
      SELECT COUNT(DISTINCT target.id)::int AS documents,
        COUNT(wiki_chunks.id)::int AS chunks,
        COALESCE(SUM(pg_column_size(wiki_chunks.content)
          + COALESCE(pg_column_size(wiki_chunks.embedding_json), 0)
          + COALESCE(pg_column_size(wiki_chunks.embedding), 0)), 0)::bigint AS bytes
      FROM target
      LEFT JOIN wiki_chunks ON wiki_chunks.document_id = target.id
    `), [cutoff]).catch((error) => ({
      rows: [{ documents: 0, chunks: 0, bytes: "0", error: error.message }]
    }));
    return result.rows?.[0] || { documents: 0, chunks: 0, bytes: "0" };
  }

  async function cleanupVectorIndex({ cutoff } = {}) {
    const result = await query(vectorCleanupTargetQuery(`
      , deleted_chunks AS (
        DELETE FROM wiki_chunks USING target
        WHERE wiki_chunks.document_id = target.id
        RETURNING wiki_chunks.id
      ),
      deleted_documents AS (
        DELETE FROM wiki_documents USING target
        WHERE wiki_documents.id = target.id
        RETURNING wiki_documents.id
      )
      SELECT (SELECT COUNT(*)::int FROM deleted_documents) AS documents,
        (SELECT COUNT(*)::int FROM deleted_chunks) AS chunks
    `), [cutoff]).catch((error) => ({
      rows: [{ documents: 0, chunks: 0, error: error.message }]
    }));
    return result.rows?.[0] || { documents: 0, chunks: 0 };
  }

  async function readReferencedJobResultRefs() {
    const result = await query(`
      SELECT DISTINCT result_ref
      FROM (
        SELECT result->>'resultRef' AS result_ref
        FROM wiki_jobs
        WHERE result->>'resultRef' <> ''
        UNION
        SELECT data->'result'->>'resultRef' AS result_ref
        FROM wiki_jobs
        WHERE data->'result'->>'resultRef' <> ''
      ) refs
      WHERE result_ref <> ''
    `);
    return (result.rows || []).map((row) => row.result_ref).filter(Boolean);
  }

  return {
    readAuditCleanupPreview,
    cleanupAuditEvents,
    readVectorCleanupPreview,
    cleanupVectorIndex,
    readReferencedJobResultRefs
  };
}

function vectorCleanupTargetQuery(tailSql) {
  return `
    WITH target AS (
      SELECT d.id
      FROM wiki_documents d
      LEFT JOIN wiki_sources_core s ON s.id = d.source_id
      WHERE s.id IS NULL
         OR (d.source_type = '互联网检索资料' AND d.created_at < $1::timestamptz)
    )
    ${tailSql}
  `;
}

module.exports = { createPostgresOperationalCleanupStore };
