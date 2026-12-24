"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../relation-model.js");

const PROJECTOR_KEY = "legacy_research_graph_migration_v1";
const LEGACY_EDGE_TYPES = Object.freeze({
  report_discusses_topic: "topic",
  report_mentions_technology: "technology",
  report_mentions_standard: "standard"
});

function projectLegacyResearchGraphRelations(report = {}, edges = [], options = {}) {
  if (!report.id) return emptyProjection();
  const reportNode = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: report.id,
    label: report.title || report.id
  });
  const nodes = [reportNode];
  const assertions = [];
  const evidence = [];
  const seen = new Set();

  for (const edge of edges) {
    const displayType = LEGACY_EDGE_TYPES[edge.edgeType];
    const label = String(edge.objectLabel || "").trim();
    const quote = String(edge.evidenceText || "").trim();
    if (!displayType || !label || !quote) continue;
    const objectNode = createConceptNode({
      displayType,
      normalizedKey: edge.objectNormalizedKey || label,
      label,
      data: { migratedFromLegacyGraph: true }
    });
    const identity = `${edge.edgeType}:${objectNode.id}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const assertion = createAssertion({
      subjectNodeId: reportNode.id,
      predicate: edge.edgeType,
      objectNodeId: objectNode.id,
      ownerType: "wiki_entry",
      ownerId: report.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: options.sourceRevision || "",
      trustTier: "extracted",
      acceptanceMode: "legacy_migrated",
      confidence: edge.confidence,
      extractorVersion: edge.extractorVersion || "",
      data: {
        legacyEdgeId: edge.id || "",
        migratedFromLegacyGraph: true
      }
    });
    nodes.push(objectNode);
    assertions.push(assertion);
    evidence.push(createEvidence({
      assertionId: assertion.id,
      evidenceType: "legacy_graph_edge",
      sourceId: edge.sourceId || "",
      entryId: report.id,
      quote,
      contentHash: options.contentRevision?.(quote) || "",
      sourceStrength: "legacy_extracted",
      data: {
        legacyEdgeId: edge.id || "",
        legacyExtractorVersion: edge.extractorVersion || ""
      }
    }));
  }

  return {
    projectorKey: PROJECTOR_KEY,
    nodes: dedupeNodes(nodes),
    assertions,
    evidence
  };
}

function dedupeNodes(nodes = []) {
  return Array.from(new Map(nodes.map((node) => [node.id, node])).values());
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  LEGACY_EDGE_TYPES,
  PROJECTOR_KEY,
  projectLegacyResearchGraphRelations
};
