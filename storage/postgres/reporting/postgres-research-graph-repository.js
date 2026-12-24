const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { EXTRACTOR_VERSION } = require("../../../report/research-graph-constants.js");
const {
  dedupeBy,
  edgeFromRow,
  graphNodeId,
  nodeFromRow
} = require("../../../report/research-graph-model.js");
const { normalizeCompanyTaxonomy } = require("../../../report/research-graph-taxonomy.js");
const {
  createPostgresResearchGraphIndustryQuery
} = require("./postgres-research-graph-industry-query.js");

function createResearchGraphRepository({
  postgresWikiStore,
  investmentFieldTaxonomy = [],
  now = () => new Date().toISOString(),
  withRelationExecutionTransaction = null
} = {}) {
  const industryQuery = createPostgresResearchGraphIndustryQuery({ query: postgresWikiStore.query });
  async function writeReportGraph(reportEntryId, graph, options = {}) {
    const target = {
      ownerType: "wiki_entry",
      ownerId: reportEntryId,
      projectorKey: "industry_research_graph_v1",
      ownerUpdatedAt: options.ownerUpdatedAt
    };
    const action = async (tx) => {
      await tx.query("DELETE FROM research_graph_mentions WHERE report_entry_id = $1", [reportEntryId]);
      await tx.query("DELETE FROM research_graph_edges WHERE report_entry_id = $1", [reportEntryId]);
      await writeNodes(tx, graph.nodes);
      await writeEdges(tx, graph.edges);
      await writeMentions(tx, graph.mentions);
      return Result.ok();
    };
    if (options.relationExecution) {
      if (typeof withRelationExecutionTransaction !== "function") {
        return Result.fail("Research graph execution guard unavailable", {
          code: "RELATION_PROJECTION_EXECUTION_GUARD_UNAVAILABLE"
        });
      }
      return withRelationExecutionTransaction(postgresWikiStore, options.relationExecution, target, action);
    }
    return postgresWikiStore.withClient(client => withTransaction(client, action));
  }

  async function readNodes(ids) {
    const uniqueIds = Array.from(new Set((ids || []).filter(Boolean)));
    if (!uniqueIds.length) return [];
    const result = await postgresWikiStore.query(`
      SELECT *
      FROM research_graph_nodes
      WHERE id = ANY($1::text[])
    `, [uniqueIds]);
    return (result?.rows || []).map(nodeFromRow);
  }

  async function readReportGraph(reportEntryId, options = {}) {
    const depth = Math.max(1, Math.min(Number(options.depth || 1), 2));
    const reportNodeId = graphNodeId("report", `entry:${reportEntryId}`);
    const nodeIds = new Set([reportNodeId]);
    let edges = [];
    for (let i = 0; i < depth; i += 1) {
      const frontier = Array.from(nodeIds);
      if (!frontier.length) break;
      const result = await postgresWikiStore.query(`
        SELECT *
        FROM research_graph_edges
        WHERE from_node_id = ANY($1::text[])
           OR to_node_id = ANY($1::text[])
           OR report_entry_id = $2
      `, [frontier, reportEntryId]);
      for (const row of result?.rows || []) {
        edges.push(edgeFromRow(row));
        nodeIds.add(row.from_node_id);
        nodeIds.add(row.to_node_id);
      }
    }
    edges = dedupeBy(edges, (edge) => edge.id);
    const nodes = await readNodes(Array.from(nodeIds));
    const explicitAdjacentReports = nodes
      .filter((node) => node.type === "report" && node.entryId && node.entryId !== reportEntryId)
      .slice(0, 20);
    const relatedReports = await readRelatedReports(reportEntryId, nodes);
    for (const report of relatedReports) nodeIds.add(report.id);
    const finalNodes = relatedReports.length ? await readNodes(Array.from(nodeIds)) : nodes;
    return {
      nodes: finalNodes,
      edges,
      adjacentReports: dedupeBy([...explicitAdjacentReports, ...relatedReports], (node) => node.id).slice(0, 20)
    };
  }

  async function readRelatedReports(reportEntryId, nodes = []) {
    const sharedNodeIds = nodes
      .filter((node) => ["topic", "technology", "standard", "source"].includes(node.type))
      .map((node) => node.id)
      .filter(Boolean);
    if (!sharedNodeIds.length) return [];
    const result = await postgresWikiStore.query(`
      WITH related AS (
        SELECT
          e.report_entry_id,
          COUNT(DISTINCT e.to_node_id) AS shared_count,
          MAX(e.updated_at) AS latest_edge_at
        FROM research_graph_edges e
        WHERE e.to_node_id = ANY($1::text[])
          AND e.report_entry_id <> $2
          AND e.report_entry_id <> ''
        GROUP BY e.report_entry_id
      )
      SELECT n.*, related.shared_count, related.latest_edge_at
      FROM related
      JOIN research_graph_nodes n
        ON n.node_type = 'report'
       AND n.entry_id = related.report_entry_id
      ORDER BY related.shared_count DESC, related.latest_edge_at DESC NULLS LAST, n.label
      LIMIT 20
    `, [sharedNodeIds, reportEntryId]);
    return (result?.rows || []).map((row) => ({
      ...nodeFromRow(row),
      data: {
        ...(row.data || {}),
        sharedCount: Number(row.shared_count || 0)
      }
    }));
  }

  async function readCompanyTaxonomy() {
    const configured = postgresWikiStore.readCompanyDirectoryTaxonomy
      ? await postgresWikiStore.readCompanyDirectoryTaxonomy()
      : [];
    const normalized = normalizeCompanyTaxonomy(configured);
    return normalized.length ? normalized : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
  }

  async function readIndustryReportNodesForCandidates() {
    const result = await postgresWikiStore.query(`
      SELECT entry_id, label, normalized_key, updated_at
      FROM research_graph_nodes
      WHERE node_type = 'report'
        AND entry_id IS NOT NULL
      ORDER BY updated_at DESC, label
      LIMIT 240
    `);
    return (result?.rows || []).map((row) => ({
      entryId: row.entry_id || "",
      label: row.label || "",
      normalizedKey: row.normalized_key || "",
      updatedAt: row.updated_at || ""
    })).filter((row) => row.entryId && row.label);
  }

  async function writeNodes(tx, nodes = []) {
    for (const node of nodes) {
      await tx.query(`
        INSERT INTO research_graph_nodes (id, node_type, label, normalized_key, entry_id, source_id, data, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8)
        ON CONFLICT (node_type, normalized_key) DO UPDATE SET
          label = EXCLUDED.label,
          entry_id = COALESCE(EXCLUDED.entry_id, research_graph_nodes.entry_id),
          source_id = COALESCE(EXCLUDED.source_id, research_graph_nodes.source_id),
          data = research_graph_nodes.data || EXCLUDED.data,
          updated_at = EXCLUDED.updated_at
      `, [node.id, node.type, node.label, node.normalizedKey, node.entryId || null, node.sourceId || null, JSON.stringify(node.data || {}), node.updatedAt || now()]);
    }
  }

  async function writeEdges(tx, edges = []) {
    for (const edge of edges) {
      await tx.query(`
        INSERT INTO research_graph_edges (id, edge_type, from_node_id, to_node_id, report_entry_id, source_id, confidence, evidence_text, extractor_version, data, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $11)
        ON CONFLICT (edge_type, from_node_id, to_node_id, report_entry_id) DO UPDATE SET
          source_id = EXCLUDED.source_id,
          confidence = EXCLUDED.confidence,
          evidence_text = EXCLUDED.evidence_text,
          extractor_version = EXCLUDED.extractor_version,
          data = EXCLUDED.data,
          updated_at = EXCLUDED.updated_at
      `, [edge.id, edge.type, edge.from, edge.to, edge.reportEntryId || "", edge.sourceId || "", edge.confidence ?? null, edge.evidenceText || "", edge.extractorVersion || EXTRACTOR_VERSION, JSON.stringify(edge.data || {}), edge.updatedAt || now()]);
    }
  }

  async function writeMentions(tx, mentions = []) {
    for (const mention of mentions) {
      await tx.query(`
        INSERT INTO research_graph_mentions (id, node_id, report_entry_id, source_id, section, mention_text, evidence_text, start_offset, end_offset, confidence, extractor_version, data, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
      `, [
        mention.id,
        mention.nodeId,
        mention.reportEntryId,
        mention.sourceId || null,
        mention.section || "",
        mention.mentionText || "",
        mention.evidenceText || "",
        Number.isInteger(mention.startOffset) ? mention.startOffset : null,
        Number.isInteger(mention.endOffset) ? mention.endOffset : null,
        mention.confidence ?? null,
        mention.extractorVersion || EXTRACTOR_VERSION,
        JSON.stringify(mention.data || {}),
        mention.createdAt || now()
      ]);
    }
  }

  return {
    writeReportGraph,
    readReportGraph,
    readNodes,
    readRelatedReports,
    readCompanyTaxonomy,
    readIndustryReportNodesForCandidates,
    readIndustryReportRelationRows: industryQuery.readIndustryReportRelationRows,
    edgeFromRow
  };
}

module.exports = { createPostgresResearchGraphRepository: createResearchGraphRepository };
