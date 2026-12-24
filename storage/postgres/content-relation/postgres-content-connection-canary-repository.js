"use strict";

const {
  storedEmbeddingPredicate
} = require("../postgres-vector-embedding-sql.js");

function createPostgresContentConnectionCanaryRepository({ postgresWikiStore } = {}) {
  async function listContentConnectionCanaryEntries({
    limit = 5,
    recentDays = 30,
    projectorKey = "",
    scope = "recent_industry"
  } = {}) {
    const normalizedProjectorKey = String(projectorKey || "").trim();
    if (!normalizedProjectorKey) throw new TypeError("projectorKey is required");
    const result = await postgresWikiStore.query(`
      WITH eligible AS (
        SELECT
          entry.id AS entry_id,
          entry.title,
          entry.entry_type,
          COALESCE(entry.data->>'researchTemplate', '') AS research_template,
          entry.updated_at,
          entry.content_hash,
          COALESCE(entry.updated_at >= now() - make_interval(days => $2), false) AS recent,
          NOT EXISTS (
            SELECT 1
            FROM content_relation_assertions assertion
            WHERE assertion.owner_type = 'wiki_entry'
              AND assertion.owner_id = entry.id
              AND assertion.projector_key = $3
              AND assertion.lifecycle_status = 'active'
          ) AS content_isolated,
          EXISTS (
            SELECT 1
            FROM wiki_chunks chunk
            WHERE chunk.metadata->>'resourceType' = 'wiki-entry'
              AND chunk.metadata->>'entryId' = entry.id
              AND ${storedEmbeddingPredicate("chunk")}
          ) AS search_index_ready,
          EXISTS (
            SELECT 1
            FROM content_relation_projection_runs run
            WHERE run.owner_type = 'wiki_entry'
              AND run.owner_id = entry.id
              AND run.projector_key = $3
              AND run.source_revision = entry.content_hash
              AND run.status = 'completed'
          ) AS planner_current
        FROM wiki_entries entry
        WHERE entry.status = '已发布'
          AND (
            entry.entry_type = '速递'
            OR (
              entry.entry_type = '行业'
              AND COALESCE(entry.data->>'renderMode', '') = 'markdown'
            )
          )
      )
      SELECT *
      FROM eligible
      WHERE NOT planner_current
        AND (recent OR content_isolated)
        AND (
          $4 = 'all'
          OR ($4 = 'recent_industry' AND entry_type = '行业' AND recent)
          OR ($4 = 'paper' AND research_template = 'paper_analysis')
          OR ($4 = 'prospectus' AND research_template = 'prospectus_analysis')
          OR ($4 = 'historical' AND entry_type = '行业' AND NOT recent)
          OR ($4 = 'brief' AND entry_type = '速递')
        )
      ORDER BY
        ((recent::int) + (content_isolated::int)) DESC,
        recent DESC,
        updated_at DESC NULLS LAST,
        entry_id
      LIMIT $1
    `, [
      safeLimit(limit),
      safeRecentDays(recentDays),
      normalizedProjectorKey,
      String(scope || "recent_industry").trim()
    ]);
    return (result.rows || []).map(mapCanaryEntry);
  }

  return { listContentConnectionCanaryEntries };
}

function mapCanaryEntry(row = {}) {
  const recent = row.recent === true;
  const contentIsolated = row.content_isolated === true;
  return {
    entryId: String(row.entry_id || "").trim(),
    title: String(row.title || "").trim(),
    entryType: String(row.entry_type || "").trim(),
    updatedAt: row.updated_at || null,
    sourceRevision: String(row.content_hash || "").trim(),
    recent,
    contentIsolated,
    searchIndexReady: row.search_index_ready === true,
    selectionReasons: [
      recent ? "recent" : "",
      contentIsolated ? "content_isolated" : ""
    ].filter(Boolean)
  };
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 5), 20));
}

function safeRecentDays(value) {
  return Math.max(1, Math.min(Number(value || 30), 365));
}

module.exports = {
  createPostgresContentConnectionCanaryRepository,
  mapCanaryEntry,
  safeLimit,
  safeRecentDays
};
