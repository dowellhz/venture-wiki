const { EXTRACTOR_VERSION, DEFAULT_KNOWLEDGE_BASE } = require("./research-graph-constants.js");
const { dedupeBy, normalizeKey } = require("./research-graph-model.js");
const { normalizeKnowledgeBase } = require("./research-graph-knowledge-store.js");
const { normalizeCompanyTaxonomy, normalizeConceptText } = require("./research-graph-taxonomy.js");

function buildKnowledgeRelationEdges(nodes = [], existingEdges = [], knowledgeBase = normalizeKnowledgeBase(DEFAULT_KNOWLEDGE_BASE)) {
  const reportNodes = (nodes || []).filter((node) => node.type === "report" && node.entryId);
  if (reportNodes.length < 2) return [];
  const conceptsByEntry = new Map(reportNodes.map((node) => [node.entryId, matchKnowledgeConcepts(node.label, knowledgeBase.concepts)]));
  const nodeByEntryId = new Map(reportNodes.map((node) => [node.entryId, node]));
  const existingKeys = new Set((existingEdges || []).map((edge) => sortedEntryKey(
    entryIdForReportNode(nodes, edge.from),
    entryIdForReportNode(nodes, edge.to)
  )).filter(Boolean));
  const edges = [];
  for (const relation of knowledgeBase.relations) {
    appendKnowledgeEdgesForRelation({ relation, conceptsByEntry, nodeByEntryId, existingKeys, edges });
  }
  return edges;
}

function buildKnowledgeRelationCandidates({ taxonomy = [], reportNodes = [], knowledgeBase = normalizeKnowledgeBase(DEFAULT_KNOWLEDGE_BASE), limit = 24 } = {}) {
  const existingKeys = new Set((knowledgeBase.relations || []).map((relation) => directedConceptKey(relation.from, relation.to)).filter(Boolean));
  const ignoredKeys = new Set((knowledgeBase.ignoredCandidates || []).map((relation) => directedConceptKey(relation.from, relation.to)).filter(Boolean));
  const reportMatches = buildReportMatches(reportNodes, taxonomy);
  const candidates = [];
  for (const category of normalizeCompanyTaxonomy(taxonomy)) {
    appendTaxonomyCandidates({ category, reportMatches, existingKeys, ignoredKeys, candidates });
  }
  return candidates
    .sort((a, b) => b.weight - a.weight || b.evidenceReports.length - a.evidenceReports.length || String(a.from + a.to).localeCompare(String(b.from + b.to), "zh-Hans-CN"))
    .slice(0, Math.max(1, Number(limit) || 24));
}

function buildReportMatches(reportNodes = [], taxonomy = []) {
  const terms = normalizeCompanyTaxonomy(taxonomy).flatMap((category) => [category.level1, ...category.level2]);
  const normalizedTerms = Array.from(new Set(terms.map((term) => String(term || "").trim()).filter(Boolean)))
    .map((term) => ({ term, key: normalizeConceptText(term) }))
    .filter((item) => item.key.length >= 2);
  const matches = new Map();
  for (const report of reportNodes || []) {
    const text = normalizeConceptText([report.label, report.normalizedKey].filter(Boolean).join(" "));
    for (const item of normalizedTerms) {
      if (!text.includes(item.key)) continue;
      const list = matches.get(item.key) || [];
      list.push({ entryId: report.entryId, title: report.label, matched: item.term });
      matches.set(item.key, list);
    }
  }
  return matches;
}

function findKnowledgeCandidate(candidates = [], requested = {}) {
  const target = directedConceptKey(requested.from, requested.to);
  if (!target) return null;
  return (candidates || []).find((candidate) => (
    directedConceptKey(candidate.from, candidate.to) === target
      && String(candidate.relation || "related").trim() === String(requested.relation || "related").trim()
  )) || null;
}

function hasKnowledgeRelation(relations = [], from = "", to = "") {
  const target = directedConceptKey(from, to);
  return Boolean(target) && (relations || []).some((relation) => directedConceptKey(relation.from, relation.to) === target);
}

function hasIgnoredKnowledgeCandidate(ignoredCandidates = [], from = "", to = "") {
  const target = directedConceptKey(from, to);
  return Boolean(target) && (ignoredCandidates || []).some((relation) => directedConceptKey(relation.from, relation.to) === target);
}

function removeIgnoredKnowledgeCandidate(ignoredCandidates = [], from = "", to = "") {
  const target = directedConceptKey(from, to);
  if (!target) return ignoredCandidates || [];
  return (ignoredCandidates || []).filter((relation) => directedConceptKey(relation.from, relation.to) !== target);
}

function directedConceptKey(a, b) {
  const left = normalizeConceptText(a);
  const right = normalizeConceptText(b);
  if (!left || !right || left === right) return "";
  return `${left}->${right}`;
}

function matchKnowledgeConcepts(label, concepts = normalizeKnowledgeBase(DEFAULT_KNOWLEDGE_BASE).concepts) {
  const text = normalizeConceptText(label);
  const output = new Set();
  for (const concept of concepts) {
    if (concept.terms.some((term) => text.includes(normalizeConceptText(term)))) output.add(concept.name);
  }
  return output;
}

function appendKnowledgeEdgesForRelation({ relation, conceptsByEntry, nodeByEntryId, existingKeys, edges }) {
  for (const [entryA, conceptsA] of conceptsByEntry) {
    if (!conceptsA.has(relation.from)) continue;
    for (const [entryB, conceptsB] of conceptsByEntry) {
      if (entryA === entryB || !conceptsB.has(relation.to)) continue;
      const key = sortedEntryKey(entryA, entryB);
      if (!key || existingKeys.has(key)) continue;
      const [leftEntryId, rightEntryId] = key.split("::");
      const left = nodeByEntryId.get(leftEntryId);
      const right = nodeByEntryId.get(rightEntryId);
      if (!left || !right) continue;
      existingKeys.add(key);
      edges.push(makeKnowledgeEdge({ left, right, leftEntryId, rightEntryId, relation }));
    }
  }
}

function appendTaxonomyCandidates({ category, reportMatches, existingKeys, ignoredKeys, candidates }) {
  const parent = category.level1;
  for (const child of category.level2 || []) {
    if (!child || child === parent) continue;
    const key = directedConceptKey(parent, child);
    if (!key || existingKeys.has(key) || ignoredKeys.has(key)) continue;
    const evidenceReports = dedupeBy([
      ...(reportMatches.get(normalizeConceptText(parent)) || []),
      ...(reportMatches.get(normalizeConceptText(child)) || [])
    ], (report) => report.entryId).slice(0, 6);
    if (!evidenceReports.length) continue;
    existingKeys.add(key);
    const parentHits = reportMatches.get(normalizeConceptText(parent))?.length || 0;
    const childHits = reportMatches.get(normalizeConceptText(child))?.length || 0;
    candidates.push(makeTaxonomyCandidate({ parent, child, evidenceReports, parentHits, childHits }));
  }
}

function makeKnowledgeEdge({ left, right, leftEntryId, rightEntryId, relation }) {
  return {
    id: `knowledge_relation:${leftEntryId}:${rightEntryId}:${normalizeKey(relation.from)}:${normalizeKey(relation.to)}`,
    type: "report_knowledge_relation",
    from: left.id,
    to: right.id,
    reportEntryId: "",
    sourceId: "",
    confidence: relation.weight,
    evidenceText: relation.reason || `${relation.from} ${relation.relation} ${relation.to}`,
    extractorVersion: EXTRACTOR_VERSION,
    data: {
      relationType: relation.relation,
      reason: relation.reason || `${relation.from} ${relation.relation} ${relation.to}`,
      concepts: [relation.from, relation.to],
      weight: relation.weight
    }
  };
}

function makeTaxonomyCandidate({ parent, child, evidenceReports, parentHits, childHits }) {
  return {
    id: `candidate:${normalizeKey(parent)}:${normalizeKey(child)}`,
    from: parent,
    to: child,
    relation: "contains",
    weight: Math.min(0.92, 0.58 + Math.min(evidenceReports.length, 5) * 0.06 + (parentHits && childHits ? 0.08 : 0)),
    reason: `${child} 是企业分类「${parent}」下的二级领域，且已有行业研究报告命中该领域。`,
    source: "company_taxonomy",
    evidenceReports
  };
}

function entryIdForReportNode(nodes = [], nodeId = "") {
  return (nodes || []).find((node) => node.id === nodeId && node.type === "report")?.entryId || "";
}

function sortedEntryKey(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left || !right || left === right) return "";
  return [left, right].sort().join("::");
}

module.exports = {
  buildKnowledgeRelationEdges,
  buildKnowledgeRelationCandidates,
  buildReportMatches,
  findKnowledgeCandidate,
  hasKnowledgeRelation,
  hasIgnoredKnowledgeCandidate,
  removeIgnoredKnowledgeCandidate,
  directedConceptKey,
  matchKnowledgeConcepts
};
