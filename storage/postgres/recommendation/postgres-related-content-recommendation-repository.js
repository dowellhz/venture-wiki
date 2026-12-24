"use strict";

function createPostgresRelatedContentRecommendationRepository({ postgresWikiStore } = {}) {
  async function readRelatedContentCorpusVersion() {
    const result = await postgresWikiStore.query(`
      SELECT md5(concat_ws(':',
        COALESCE((SELECT MAX(updated_at)::text FROM content_relation_assertions), ''),
        COALESCE((SELECT COUNT(*)::text FROM content_relation_assertions
          WHERE lifecycle_status = 'active'), '0'),
        COALESCE((SELECT MAX(updated_at)::text FROM wiki_entries
          WHERE status = '已发布' AND entry_type IN ('公司', '行业', '速递')), '')
      )) AS version
    `);
    return String(result.rows?.[0]?.version || "");
  }

  async function readRelatedContentCandidates({
    subjectEntryId,
    candidateTypes = ["report", "brief"],
    limit = 10
  } = {}) {
    const result = await postgresWikiStore.query(`
      WITH owner_node AS (
        SELECT id
        FROM content_relation_nodes
        WHERE canonical_ref_type = 'wiki_entry'
          AND canonical_ref_id = $1
          AND lifecycle_status = 'active'
        LIMIT 1
      ),
      owner_neighbors AS (
        SELECT CASE
          WHEN assertion.subject_node_id = owner_node.id THEN assertion.object_node_id
          ELSE assertion.subject_node_id
        END AS node_id
        FROM owner_node
        JOIN content_relation_assertions assertion
          ON assertion.lifecycle_status = 'active'
         AND (assertion.subject_node_id = owner_node.id OR assertion.object_node_id = owner_node.id)
      ),
      direct_candidates AS (
        SELECT candidate.id AS node_id, 1::int AS direct_count, 0::int AS shared_count
        FROM owner_node
        JOIN content_relation_assertions assertion
          ON assertion.lifecycle_status = 'active'
         AND (assertion.subject_node_id = owner_node.id OR assertion.object_node_id = owner_node.id)
        JOIN content_relation_nodes candidate
          ON candidate.id = CASE
            WHEN assertion.subject_node_id = owner_node.id THEN assertion.object_node_id
            ELSE assertion.subject_node_id
          END
         AND candidate.lifecycle_status = 'active'
         AND candidate.canonical_ref_type = 'wiki_entry'
         AND candidate.canonical_ref_id <> $1
      ),
      shared_candidates AS (
        SELECT candidate.id AS node_id, 0::int AS direct_count,
               COUNT(DISTINCT neighbor.node_id)::int AS shared_count
        FROM owner_neighbors neighbor
        JOIN content_relation_assertions assertion
          ON assertion.lifecycle_status = 'active'
         AND (assertion.subject_node_id = neighbor.node_id OR assertion.object_node_id = neighbor.node_id)
        JOIN content_relation_nodes candidate
          ON candidate.id = CASE
            WHEN assertion.subject_node_id = neighbor.node_id THEN assertion.object_node_id
            ELSE assertion.subject_node_id
          END
         AND candidate.lifecycle_status = 'active'
         AND candidate.canonical_ref_type = 'wiki_entry'
         AND candidate.canonical_ref_id <> $1
        GROUP BY candidate.id
      ),
      ranked AS (
        SELECT node_id, SUM(direct_count)::int AS direct_count,
               SUM(shared_count)::int AS shared_count
        FROM (
          SELECT * FROM direct_candidates
          UNION ALL
          SELECT * FROM shared_candidates
        ) combined
        GROUP BY node_id
      )
      SELECT entry.id, entry.title, entry.entry_type, entry.content_hash, entry.updated_at,
             node.display_type, ranked.direct_count, ranked.shared_count
      FROM ranked
      JOIN content_relation_nodes node ON node.id = ranked.node_id
      JOIN wiki_entries entry ON entry.id = node.canonical_ref_id
      WHERE entry.status = '已发布'
        AND node.display_type = ANY($2::text[])
      ORDER BY ranked.direct_count DESC, ranked.shared_count DESC,
               entry.updated_at DESC NULLS LAST, entry.id
      LIMIT $3
    `, [
      clean(subjectEntryId),
      candidateTypes.map(clean).filter(Boolean),
      safeLimit(limit)
    ]);
    return (result.rows || []).map((row) => ({
      id: row.id,
      title: row.title || "",
      entryType: row.entry_type || "",
      displayType: row.display_type || "",
      contentHash: row.content_hash || "",
      updatedAt: row.updated_at,
      directCount: Number(row.direct_count || 0),
      sharedCount: Number(row.shared_count || 0)
    }));
  }

  return {
    readRelatedContentCandidates,
    readRelatedContentCorpusVersion
  };
}

function clean(value) {
  return String(value || "").trim();
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 10), 100));
}

module.exports = {
  createPostgresRelatedContentRecommendationRepository
};
