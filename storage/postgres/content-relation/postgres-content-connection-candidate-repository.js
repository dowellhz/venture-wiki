"use strict";

const {
  comparableEmbeddingExpression,
  storedEmbeddingPredicate
} = require("../postgres-vector-embedding-sql.js");

function createPostgresContentConnectionCandidateRepository({ postgresWikiStore } = {}) {
  async function hasEntryVectorIndex({ ownerEntryId } = {}) {
    const result = await postgresWikiStore.query(`
      SELECT EXISTS (
        SELECT 1
        FROM wiki_chunks
        WHERE metadata->>'resourceType' = 'wiki-entry'
          AND metadata->>'entryId' = $1
          AND ${storedEmbeddingPredicate("wiki_chunks")}
      ) AS ready
    `, [String(ownerEntryId || "").trim()]);
    return result.rows?.[0]?.ready === true;
  }

  async function readRelationOverlapCandidates({ ownerEntryId, limit = 30 } = {}) {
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
        FROM content_relation_assertions assertion
        CROSS JOIN owner_node
        WHERE assertion.lifecycle_status = 'active'
          AND (assertion.subject_node_id = owner_node.id OR assertion.object_node_id = owner_node.id)
      ),
      matches AS (
        SELECT candidate.canonical_ref_id AS entry_id,
               COUNT(DISTINCT neighbor.node_id)::int AS shared_relation_count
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
         AND candidate.display_type IN ('report', 'brief')
        GROUP BY candidate.canonical_ref_id
      )
      SELECT entry.id AS entry_id, entry.title, entry.entry_type, entry.updated_at,
             entry.content_hash, COALESCE(entry.data->>'researchTemplate', '') AS research_template,
             matches.shared_relation_count
      FROM matches
      JOIN wiki_entries entry ON entry.id = matches.entry_id
      WHERE entry.status = '已发布'
      ORDER BY matches.shared_relation_count DESC, entry.updated_at DESC NULLS LAST, entry.id
      LIMIT $2
    `, [String(ownerEntryId || "").trim(), safeLimit(limit)]);
    return (result.rows || []).map((row) => mapCandidate(row, "relation_overlap", {
      sharedRelationCount: Number(row.shared_relation_count || 0)
    }));
  }

  async function readVectorCandidates({ ownerEntryId, limit = 30 } = {}) {
    const result = await postgresWikiStore.query(`
      WITH owner_embedding AS (
        SELECT
          ${comparableEmbeddingExpression("owner_chunk")} AS embedding_value,
          owner_chunk.embedding_dim
        FROM wiki_chunks owner_chunk
        WHERE owner_chunk.metadata->>'resourceType' = 'wiki-entry'
          AND owner_chunk.metadata->>'entryId' = $1
          AND ${storedEmbeddingPredicate("owner_chunk")}
        ORDER BY owner_chunk.chunk_index
        LIMIT 1
      ),
      ranked_candidates AS (
        SELECT entry.id AS entry_id, entry.title, entry.entry_type, entry.updated_at,
               entry.content_hash, COALESCE(entry.data->>'researchTemplate', '') AS research_template,
               chunk.content AS snippet,
               1 - (${comparableEmbeddingExpression("chunk")} <=> owner_embedding.embedding_value) AS similarity
        FROM owner_embedding
        JOIN wiki_chunks chunk
          ON chunk.metadata->>'resourceType' = 'wiki-entry'
         AND chunk.metadata->>'entryId' <> $1
         AND chunk.embedding_dim = owner_embedding.embedding_dim
         AND ${storedEmbeddingPredicate("chunk")}
        JOIN wiki_entries entry ON entry.id = chunk.metadata->>'entryId'
        WHERE entry.status = '已发布'
          AND (entry.entry_type = '速递'
            OR (entry.entry_type = '行业' AND COALESCE(entry.data->>'renderMode', '') = 'markdown'))
      )
      SELECT *
      FROM ranked_candidates
      ORDER BY similarity DESC, updated_at DESC NULLS LAST, entry_id
      LIMIT $2
    `, [String(ownerEntryId || "").trim(), safeLimit(limit)]);
    return (result.rows || []).map((row) => mapCandidate(row, "vector", {
      similarity: Number(row.similarity || 0),
      snippet: String(row.snippet || "").slice(0, 1200)
    }));
  }

  async function readTemporalCandidates({ ownerEntryId, limit = 30 } = {}) {
    const result = await postgresWikiStore.query(`
      WITH owner AS (
        SELECT id, entry_type, updated_at,
               COALESCE(data->>'researchTemplate', '') AS research_template
        FROM wiki_entries
        WHERE id = $1 AND status = '已发布'
        LIMIT 1
      )
      SELECT entry.id AS entry_id, entry.title, entry.entry_type, entry.updated_at,
             entry.content_hash, COALESCE(entry.data->>'researchTemplate', '') AS research_template,
             ABS(EXTRACT(EPOCH FROM (entry.updated_at - owner.updated_at))) AS time_distance_seconds
      FROM owner
      JOIN wiki_entries entry
        ON entry.id <> owner.id
       AND entry.status = '已发布'
       AND (entry.entry_type = '速递'
         OR (entry.entry_type = '行业' AND COALESCE(entry.data->>'renderMode', '') = 'markdown'))
       AND (
         (owner.research_template <> ''
           AND COALESCE(entry.data->>'researchTemplate', '') = owner.research_template)
         OR (owner.research_template = '' AND entry.entry_type = owner.entry_type)
       )
      ORDER BY ABS(EXTRACT(EPOCH FROM (entry.updated_at - owner.updated_at))),
               entry.updated_at DESC NULLS LAST, entry.id
      LIMIT $2
    `, [String(ownerEntryId || "").trim(), safeLimit(limit)]);
    return (result.rows || []).map((row) => mapCandidate(row, "temporal", {
      timeDistanceSeconds: Number(row.time_distance_seconds || 0)
    }));
  }

  async function readCompanyContextCandidates({ ownerEntryId, limit = 30 } = {}) {
    const result = await postgresWikiStore.query(`
      WITH owner_node AS (
        SELECT id
        FROM content_relation_nodes
        WHERE canonical_ref_type = 'wiki_entry'
          AND canonical_ref_id = $1
          AND display_type = 'report'
          AND lifecycle_status = 'active'
        LIMIT 1
      ),
      company_matches AS (
        SELECT object.canonical_ref_id AS entry_id, COUNT(*)::int AS direct_relation_count
        FROM owner_node
        JOIN content_relation_assertions assertion
          ON assertion.subject_node_id = owner_node.id
         AND assertion.lifecycle_status = 'active'
         AND assertion.predicate IN ('report_mentions_company', 'report_profiles_company')
        JOIN content_relation_nodes object
          ON object.id = assertion.object_node_id
         AND object.display_type = 'company'
         AND object.canonical_ref_type = 'wiki_entry'
         AND object.canonical_ref_id <> ''
         AND object.lifecycle_status = 'active'
        GROUP BY object.canonical_ref_id
      )
      SELECT entry.id AS entry_id, entry.title, entry.entry_type, entry.updated_at,
             entry.content_hash, '' AS research_template,
             company_matches.direct_relation_count
      FROM company_matches
      JOIN wiki_entries entry ON entry.id = company_matches.entry_id
      WHERE entry.status = '已发布' AND entry.entry_type = '公司'
      ORDER BY company_matches.direct_relation_count DESC,
               entry.updated_at DESC NULLS LAST, entry.id
      LIMIT $2
    `, [String(ownerEntryId || "").trim(), safeLimit(limit)]);
    return (result.rows || []).map((row) => mapCandidate(row, "company_context", {
      directRelationCount: Number(row.direct_relation_count || 0)
    }));
  }

  return {
    hasEntryVectorIndex,
    readCompanyContextCandidates,
    readRelationOverlapCandidates,
    readTemporalCandidates,
    readVectorCandidates
  };
}

function mapCandidate(row = {}, method, signals = {}) {
  return {
    id: String(row.entry_id || "").trim(),
    title: String(row.title || "").trim(),
    entryType: String(row.entry_type || "").trim(),
    updatedAt: row.updated_at || null,
    contentHash: String(row.content_hash || "").trim(),
    researchTemplate: String(row.research_template || "").trim(),
    sourceType: method,
    retrievalSignals: { [method]: signals }
  };
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 30), 100));
}

module.exports = {
  createPostgresContentConnectionCandidateRepository
};
