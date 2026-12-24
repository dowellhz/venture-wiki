const { COMMON_RELATION_LABELS, EXTRACTOR_VERSION } = require("./research-graph-constants.js");
const { buildKnowledgeRelationEdges } = require("./research-graph-knowledge-relations.js");
const { inferTaxonomyCategory } = require("./research-graph-taxonomy.js");

function createResearchGraphIndustryService({
  repository,
  loadKnowledgeBase
} = {}) {
  async function getIndustryReportGraph(options = {}) {
    const limit = Math.max(2, Math.min(Number(options.limit || 80), 200));
    const edgeLimit = Math.max(1, Math.min(Number(options.edgeLimit || 160), 500));
    const minSharedNodes = Math.max(1, Math.min(Number(options.minSharedNodes || 2), 10));
    const excludedLabels = Array.from(COMMON_RELATION_LABELS);
    const { nodeRows, edgeRows } = await repository.readIndustryReportRelationRows({
      limit,
      edgeLimit,
      excludedLabels,
      minSharedNodes
    });
    const taxonomy = await repository.readCompanyTaxonomy();
    const nodeByEntryId = new Map(nodeRows.map((row) => [row.entry_id, row]));
    const nodes = nodeRows.map((row) => toIndustryReportNode(row, taxonomy));
    const edges = edgeRows
      .filter((row) => nodeByEntryId.has(row.entry_a) && nodeByEntryId.has(row.entry_b))
      .map((row) => toSharedReportEdge(row, nodeByEntryId));
    const knowledgeEdges = buildKnowledgeRelationEdges(nodes, edges, await loadKnowledgeBase());
    return {
      ok: true,
      graphType: "industry_reports",
      nodes,
      edges: mergeIndustryReportEdges(edges, knowledgeEdges)
    };
  }

  return { getIndustryReportGraph };
}

function toIndustryReportNode(row, taxonomy) {
  return {
    id: row.id,
    type: "report",
    label: row.label || row.entry_id,
    normalizedKey: `entry:${row.entry_id}`,
    entryId: row.entry_id,
    sourceId: "",
    data: {
      relationWeight: Number(row.relation_weight || 0),
      updatedAt: row.updated_at || "",
      category: inferTaxonomyCategory(row.label || "", taxonomy)
    }
  };
}

function toSharedReportEdge(row, nodeByEntryId) {
  return {
    id: `report_relation:${row.entry_a}:${row.entry_b}`,
    type: "report_related_report",
    from: nodeByEntryId.get(row.entry_a).id,
    to: nodeByEntryId.get(row.entry_b).id,
    reportEntryId: "",
    sourceId: "",
    confidence: null,
    evidenceText: "",
    extractorVersion: EXTRACTOR_VERSION,
    data: { sharedCount: Number(row.shared_count || 0) }
  };
}

function mergeIndustryReportEdges(sharedEdges = [], knowledgeEdges = []) {
  const byPair = new Map();
  for (const edge of [...sharedEdges, ...knowledgeEdges]) {
    const key = [edge.from, edge.to].sort().join("::");
    const existing = byPair.get(key);
    if (!existing || edgePriority(edge) > edgePriority(existing)) byPair.set(key, edge);
  }
  return Array.from(byPair.values());
}

function edgePriority(edge = {}) {
  if (edge.type === "report_related_report") return 2 + Number(edge.data?.sharedCount || 0) / 100;
  if (edge.type === "report_knowledge_relation") return 1 + Number(edge.data?.weight || edge.confidence || 0) / 100;
  return 0;
}

module.exports = {
  createResearchGraphIndustryService,
  mergeIndustryReportEdges
};
