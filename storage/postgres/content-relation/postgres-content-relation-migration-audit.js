"use strict";

function createPostgresContentRelationMigrationAudit({ postgresWikiStore, projectionVersion = "" } = {}) {
  async function readMigrationMetrics() {
    const result = await postgresWikiStore.query(`
      SELECT
        (SELECT COUNT(*) FROM research_graph_nodes)::int AS legacy_node_count,
        (SELECT COUNT(*) FROM research_graph_edges)::int AS legacy_edge_count,
        (SELECT COUNT(*) FROM research_graph_mentions)::int AS legacy_mention_count,
        (SELECT COUNT(DISTINCT report_entry_id) FROM research_graph_edges
          WHERE COALESCE(report_entry_id, '') <> '')::int AS legacy_report_count,
        (SELECT COUNT(*) FROM content_relation_nodes)::int AS relation_node_count,
        (SELECT COUNT(*) FROM content_relation_assertions
          WHERE lifecycle_status = 'active')::int AS active_assertion_count,
        (SELECT COUNT(*) FROM content_relation_evidence
          WHERE lifecycle_status = 'active')::int AS active_evidence_count,
        (SELECT COUNT(*) FROM wiki_entries)::int AS relation_entry_count,
        (SELECT COUNT(DISTINCT owner_id) FROM content_relation_projection_runs
          WHERE owner_type = 'wiki_entry'
            AND projector_key IN (
              'person_company_v1',
              'company_person_v1',
              'company_industry_v1',
              'paper_report_v1'
            )
            AND ($1 = '' OR COALESCE(data->>'projectionVersion', '') = $1)
            AND status = 'completed')::int AS projected_entry_count,
        (SELECT COUNT(*) FROM wiki_us_companies)::int AS us_company_count,
        (SELECT COUNT(*) FROM wiki_us_company_projections
          WHERE projection_type = 'funding')::int AS canonical_funding_company_count,
        (SELECT COUNT(DISTINCT owner_id) FROM content_relation_projection_runs
          WHERE owner_type = 'us_company'
            AND projector_key = 'us_company_funding_v1'
            AND status = 'completed')::int AS projected_us_company_count,
        (SELECT COUNT(*) FROM (
          SELECT canonical_ref_type, canonical_ref_id
          FROM content_relation_nodes
          WHERE canonical_ref_type <> '' AND canonical_ref_id <> ''
          GROUP BY canonical_ref_type, canonical_ref_id
          HAVING COUNT(*) > 1
        ) duplicates)::int AS duplicate_canonical_ref_count,
        (SELECT COUNT(*) FROM content_relation_assertions assertion
          WHERE assertion.lifecycle_status = 'active'
            AND EXISTS (
              SELECT 1 FROM content_relation_evidence evidence
              WHERE evidence.assertion_id = assertion.id
                AND evidence.lifecycle_status = 'active'
            ))::int AS evidence_covered_assertion_count,
        (SELECT COUNT(DISTINCT legacy.report_entry_id)
          FROM research_graph_edges legacy
          WHERE COALESCE(legacy.report_entry_id, '') <> ''
            AND EXISTS (
              SELECT 1
              FROM content_relation_assertions assertion
              WHERE assertion.owner_type = 'wiki_entry'
                AND assertion.owner_id = legacy.report_entry_id
                AND assertion.lifecycle_status = 'active'
            ))::int AS matched_report_count,
        (SELECT COUNT(*) FROM research_graph_edges
          WHERE updated_at >= now() - interval '24 hours')::int AS legacy_writes_last24h
    `, [String(projectionVersion || "").trim()]);
    return mapMigrationMetrics(result.rows?.[0]);
  }
  return { readMigrationMetrics };
}

function mapMigrationMetrics(row = {}) {
  return {
    legacyNodeCount: Number(row.legacy_node_count || 0),
    legacyEdgeCount: Number(row.legacy_edge_count || 0),
    legacyMentionCount: Number(row.legacy_mention_count || 0),
    legacyReportCount: Number(row.legacy_report_count || 0),
    relationNodeCount: Number(row.relation_node_count || 0),
    activeAssertionCount: Number(row.active_assertion_count || 0),
    activeEvidenceCount: Number(row.active_evidence_count || 0),
    relationEntryCount: Number(row.relation_entry_count || 0),
    projectedEntryCount: Number(row.projected_entry_count || 0),
    usCompanyCount: Number(row.us_company_count || 0),
    canonicalFundingCompanyCount: Number(row.canonical_funding_company_count || 0),
    projectedUsCompanyCount: Number(row.projected_us_company_count || 0),
    duplicateCanonicalRefCount: Number(row.duplicate_canonical_ref_count || 0),
    evidenceCoveredAssertionCount: Number(row.evidence_covered_assertion_count || 0),
    matchedReportCount: Number(row.matched_report_count || 0),
    legacyWritesLast24h: Number(row.legacy_writes_last24h || 0)
  };
}

module.exports = {
  createPostgresContentRelationMigrationAudit,
  mapMigrationMetrics
};
