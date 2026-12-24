"use strict";

function createPostgresResearchGraphIndustryQuery({ query } = {}) {
  async function readIndustryReportRelationRows({
    limit,
    edgeLimit,
    excludedLabels,
    minSharedNodes
  } = {}) {
    const nodes = await query(`
      WITH report_nodes AS (
        SELECT id, entry_id, label, updated_at
        FROM research_graph_nodes
        WHERE node_type = 'report' AND entry_id IS NOT NULL
        ORDER BY updated_at DESC
        LIMIT $1
      ), eligible_edges AS (
        SELECT e.*
        FROM research_graph_edges e
        JOIN research_graph_nodes n ON n.id = e.to_node_id
        WHERE e.report_entry_id <> ''
          AND e.edge_type IN ('report_discusses_topic', 'report_mentions_technology', 'report_mentions_standard', 'report_uses_source')
          AND n.node_type IN ('topic', 'technology', 'standard', 'source')
          AND char_length(trim(n.label)) >= 3
          AND lower(trim(n.label)) <> ALL($2::text[])
      ), shared_edges AS (
        SELECT LEAST(a.report_entry_id, b.report_entry_id) AS entry_a,
               GREATEST(a.report_entry_id, b.report_entry_id) AS entry_b,
               COUNT(DISTINCT a.to_node_id) AS shared_count,
               MAX(GREATEST(a.updated_at, b.updated_at)) AS latest_edge_at
        FROM eligible_edges a
        JOIN eligible_edges b ON a.to_node_id = b.to_node_id AND a.report_entry_id < b.report_entry_id
        JOIN report_nodes ra ON ra.entry_id = a.report_entry_id
        JOIN report_nodes rb ON rb.entry_id = b.report_entry_id
        GROUP BY entry_a, entry_b
        HAVING COUNT(DISTINCT a.to_node_id) >= $3
      )
      SELECT rn.id, rn.entry_id, rn.label, rn.updated_at,
             COALESCE((SELECT SUM(shared_count)::int FROM shared_edges se
                       WHERE se.entry_a = rn.entry_id OR se.entry_b = rn.entry_id), 0) AS relation_weight
      FROM report_nodes rn
      ORDER BY relation_weight DESC, rn.updated_at DESC, rn.label
    `, [limit, excludedLabels, minSharedNodes]);
    const edges = await query(`
      WITH report_nodes AS (
        SELECT entry_id FROM research_graph_nodes
        WHERE node_type = 'report' AND entry_id IS NOT NULL
        ORDER BY updated_at DESC LIMIT $1
      ), eligible_edges AS (
        SELECT e.* FROM research_graph_edges e
        JOIN research_graph_nodes n ON n.id = e.to_node_id
        WHERE e.report_entry_id <> ''
          AND e.edge_type IN ('report_discusses_topic', 'report_mentions_technology', 'report_mentions_standard', 'report_uses_source')
          AND n.node_type IN ('topic', 'technology', 'standard', 'source')
          AND char_length(trim(n.label)) >= 3
          AND lower(trim(n.label)) <> ALL($2::text[])
      ), shared_edges AS (
        SELECT LEAST(a.report_entry_id, b.report_entry_id) AS entry_a,
               GREATEST(a.report_entry_id, b.report_entry_id) AS entry_b,
               COUNT(DISTINCT a.to_node_id) AS shared_count,
               MAX(GREATEST(a.updated_at, b.updated_at)) AS latest_edge_at
        FROM eligible_edges a
        JOIN eligible_edges b ON a.to_node_id = b.to_node_id AND a.report_entry_id < b.report_entry_id
        JOIN report_nodes ra ON ra.entry_id = a.report_entry_id
        JOIN report_nodes rb ON rb.entry_id = b.report_entry_id
        GROUP BY entry_a, entry_b
        HAVING COUNT(DISTINCT a.to_node_id) >= $3
      )
      SELECT * FROM shared_edges
      ORDER BY shared_count DESC, latest_edge_at DESC NULLS LAST, entry_a, entry_b
      LIMIT $4
    `, [limit, excludedLabels, minSharedNodes, edgeLimit]);
    return { nodeRows: nodes.rows || [], edgeRows: edges.rows || [] };
  }

  return { readIndustryReportRelationRows };
}

module.exports = { createPostgresResearchGraphIndustryQuery };
