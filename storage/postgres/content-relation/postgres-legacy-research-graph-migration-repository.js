"use strict";

function createPostgresLegacyResearchGraphMigrationRepository({ postgresWikiStore } = {}) {
  async function listUnmatchedReportIds({ limit = 100, offset = 0 } = {}) {
    const result = await postgresWikiStore.query(`
      SELECT DISTINCT legacy.report_entry_id
      FROM research_graph_edges legacy
      JOIN wiki_entries entry ON entry.id = legacy.report_entry_id
      WHERE COALESCE(legacy.report_entry_id, '') <> ''
        AND legacy.edge_type IN (
          'report_discusses_topic',
          'report_mentions_technology',
          'report_mentions_standard'
        )
        AND COALESCE(legacy.evidence_text, '') <> ''
        AND NOT EXISTS (
          SELECT 1
          FROM content_relation_assertions assertion
          WHERE assertion.owner_type = 'wiki_entry'
            AND assertion.owner_id = legacy.report_entry_id
            AND assertion.lifecycle_status = 'active'
        )
      ORDER BY legacy.report_entry_id
      LIMIT $1 OFFSET $2
    `, [
      Math.max(1, Math.min(Number(limit || 100), 1000)),
      Math.max(0, Number(offset || 0))
    ]);
    return (result.rows || [])
      .map((row) => String(row.report_entry_id || "").trim())
      .filter(Boolean);
  }

  async function readReportMigrationInput(reportEntryId) {
    const [entryResult, edgeResult] = await Promise.all([
      postgresWikiStore.query(`
        SELECT id, title, updated_at
        FROM wiki_entries
        WHERE id = $1
          AND entry_type = '行业'
        LIMIT 1
      `, [reportEntryId]),
      postgresWikiStore.query(`
        SELECT
          edge.id,
          edge.edge_type,
          edge.source_id,
          edge.confidence,
          edge.evidence_text,
          edge.extractor_version,
          object.label AS object_label,
          object.normalized_key AS object_normalized_key
        FROM research_graph_edges edge
        JOIN research_graph_nodes object ON object.id = edge.to_node_id
        WHERE edge.report_entry_id = $1
          AND edge.edge_type IN (
            'report_discusses_topic',
            'report_mentions_technology',
            'report_mentions_standard'
          )
          AND COALESCE(edge.evidence_text, '') <> ''
        ORDER BY edge.edge_type, object.normalized_key, edge.id
      `, [reportEntryId])
    ]);
    const entry = entryResult.rows?.[0];
    if (!entry) return null;
    return {
      report: {
        id: entry.id,
        title: entry.title || "",
        updatedAt: entry.updated_at || ""
      },
      edges: (edgeResult.rows || []).map(mapLegacyEdge)
    };
  }

  return {
    listUnmatchedReportIds,
    readReportMigrationInput
  };
}

function mapLegacyEdge(row = {}) {
  return {
    id: row.id || "",
    edgeType: row.edge_type || "",
    sourceId: row.source_id || "",
    confidence: row.confidence == null ? null : Number(row.confidence),
    evidenceText: row.evidence_text || "",
    extractorVersion: row.extractor_version || "",
    objectLabel: row.object_label || "",
    objectNormalizedKey: row.object_normalized_key || ""
  };
}

module.exports = {
  createPostgresLegacyResearchGraphMigrationRepository,
  mapLegacyEdge
};
