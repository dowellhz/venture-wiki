"use strict";

function buildLocalGraph(payload = {}, options = {}) {
  const nodeLimit = boundedInteger(options.nodeLimit, 50, 1, 100);
  const edgeLimit = boundedInteger(options.edgeLimit, 100, 1, 200);
  const relations = [
    ...(payload.outgoing || []),
    ...(payload.incoming || [])
  ];
  const nodes = new Map();
  const edges = [];
  for (const relation of relations) {
    addNode(nodes, relation.subject, nodeLimit);
    addNode(nodes, relation.object, nodeLimit);
    if (edges.length >= edgeLimit) continue;
    if (!nodes.has(relation.subject?.id) || !nodes.has(relation.object?.id)) continue;
    edges.push({
      id: relation.id,
      type: relation.predicate,
      label: relation.label || relation.predicate,
      source: relation.subject.id,
      target: relation.object.id,
      from: relation.subject.id,
      to: relation.object.id,
      trustTier: relation.trustTier || "",
      reviewStatus: relation.reviewStatus || "",
      evidenceCount: Number(relation.evidenceCount || 0),
      supportCount: Number(relation.supportCount || 0),
      conflictCount: Number(relation.conflictCount || 0)
    });
  }
  return {
    ok: true,
    entity: payload.entity || {},
    depth: 1,
    nodes: Array.from(nodes.values()),
    edges,
    truncated: relations.length > edges.length || nodes.size >= nodeLimit,
    limits: { nodeLimit, edgeLimit }
  };
}

function addNode(nodes, node, limit) {
  if (!node?.id || nodes.has(node.id) || nodes.size >= limit) return;
  nodes.set(node.id, {
    id: node.id,
    type: node.type || "",
    label: node.label || "",
    refType: node.refType || "",
    refId: node.refId || "",
    entryId: node.refType === "wiki_entry" ? node.refId || "" : "",
    lifecycleStatus: node.lifecycleStatus || ""
  });
}

function boundedInteger(value, fallback, minimum, maximum) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number)
    ? Math.max(minimum, Math.min(number, maximum))
    : fallback;
}

module.exports = {
  boundedInteger,
  buildLocalGraph
};
