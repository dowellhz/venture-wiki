const { createHash } = require("node:crypto");
const { EXTRACTOR_VERSION } = require("./research-graph-constants.js");

function makeNode(type, key, label, options = {}) {
  const normalizedKey = normalizeKey(key || label);
  return {
    id: graphNodeId(type, normalizedKey),
    type,
    label: String(label || key || type).trim(),
    normalizedKey,
    entryId: options.entryId || "",
    sourceId: options.sourceId || "",
    data: options.data || {},
    updatedAt: options.timestamp || new Date().toISOString()
  };
}

function makeEdge(type, from, to, reportEntryId, options = {}) {
  const key = `${type}:${from}:${to}:${reportEntryId || ""}`;
  return {
    id: graphEdgeId(key),
    type,
    from,
    to,
    reportEntryId,
    sourceId: options.sourceId || "",
    confidence: options.confidence,
    evidenceText: options.evidenceText || "",
    extractorVersion: EXTRACTOR_VERSION,
    data: options.data || {},
    updatedAt: options.timestamp || new Date().toISOString()
  };
}

function makeMention(node, reportEntryId, mentionText, evidenceText, options = {}) {
  return {
    id: deterministicId("mention", `${node.id}:${reportEntryId}:${mentionText}:${options.section || ""}`),
    nodeId: node.id,
    reportEntryId,
    sourceId: options.sourceId || "",
    section: options.section || "",
    mentionText,
    evidenceText,
    confidence: options.confidence,
    extractorVersion: EXTRACTOR_VERSION,
    data: {},
    createdAt: options.timestamp || new Date().toISOString()
  };
}

function nodeFromRow(row = {}) {
  return {
    id: row.id,
    type: row.node_type,
    label: row.label,
    normalizedKey: row.normalized_key,
    entryId: row.entry_id || "",
    sourceId: row.source_id || "",
    data: row.data || {}
  };
}

function edgeFromRow(row = {}) {
  return {
    id: row.id,
    type: row.edge_type,
    from: row.from_node_id,
    to: row.to_node_id,
    reportEntryId: row.report_entry_id || "",
    sourceId: row.source_id || "",
    confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
    evidenceText: row.evidence_text || "",
    extractorVersion: row.extractor_version || "",
    data: row.data || {}
  };
}

function graphNodeId(type, normalizedKey) {
  return deterministicId("rgn", `${type}:${normalizedKey}`);
}

function graphEdgeId(key) {
  return deterministicId("rge", key);
}

function deterministicId(prefix, value) {
  return `${prefix}_${createHash("sha1").update(String(value || "")).digest("hex").slice(0, 20)}`;
}

function normalizeKey(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeLabels(values) {
  const seen = new Set();
  const output = [];
  for (const value of values || []) {
    const label = String(value || "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const key = normalizeKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(label);
  }
  return output;
}

function dedupeBy(items, keyFn) {
  const seen = new Set();
  const output = [];
  for (const item of items || []) {
    const key = keyFn(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }
  return output;
}

module.exports = {
  makeNode,
  makeEdge,
  makeMention,
  nodeFromRow,
  edgeFromRow,
  graphNodeId,
  graphEdgeId,
  deterministicId,
  normalizeKey,
  normalizeLabels,
  dedupeBy
};
