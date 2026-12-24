const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_KNOWLEDGE_BASE } = require("./research-graph-constants.js");

function loadKnowledgeBase(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return normalizeKnowledgeBase(parsed);
  } catch {
    return normalizeKnowledgeBase(DEFAULT_KNOWLEDGE_BASE);
  }
}

function writeKnowledgeBase(filePath, next, liveKnowledgeBase = null) {
  const normalized = normalizeKnowledgeBase(next);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  fs.renameSync(tempPath, filePath);
  if (liveKnowledgeBase) {
    liveKnowledgeBase.concepts = normalized.concepts;
    liveKnowledgeBase.relations = normalized.relations;
    liveKnowledgeBase.ignoredCandidates = normalized.ignoredCandidates;
  }
  return normalized;
}

function normalizeKnowledgeBase(raw = {}) {
  const concepts = (Array.isArray(raw.concepts) ? raw.concepts : [])
    .map((concept) => ({
      name: String(concept?.name || "").trim(),
      terms: Array.from(new Set([concept?.name, ...(Array.isArray(concept?.terms) ? concept.terms : [])]
        .map((term) => String(term || "").trim())
        .filter(Boolean)))
    }))
    .filter((concept) => concept.name && concept.terms.length);
  const conceptNames = new Set(concepts.map((concept) => concept.name));
  const relations = (Array.isArray(raw.relations) ? raw.relations : [])
    .map((relation) => ({
      from: String(relation?.from || "").trim(),
      to: String(relation?.to || "").trim(),
      relation: String(relation?.relation || "related").trim(),
      weight: Math.max(0.1, Math.min(Number(relation?.weight || 0.5), 1)),
      reason: String(relation?.reason || "").trim()
    }))
    .filter((relation) => relation.from && relation.to && relation.from !== relation.to && conceptNames.has(relation.from) && conceptNames.has(relation.to));
  const ignoredCandidates = (Array.isArray(raw.ignoredCandidates) ? raw.ignoredCandidates : [])
    .map((candidate) => ({
      ...normalizeKnowledgeRelation(candidate),
      ignoredAt: String(candidate?.ignoredAt || "").trim(),
      ignoredBy: String(candidate?.ignoredBy || "").trim()
    }))
    .filter((candidate) => candidate.from && candidate.to && candidate.from !== candidate.to);
  return concepts.length ? { concepts, relations, ignoredCandidates } : normalizeKnowledgeBase(DEFAULT_KNOWLEDGE_BASE);
}

function normalizeKnowledgeRelation(candidate = {}) {
  const from = String(candidate.from || "").trim();
  const to = String(candidate.to || "").trim();
  return {
    from,
    to,
    relation: String(candidate.relation || "related").trim() || "related",
    weight: Math.max(0.1, Math.min(Number(candidate.weight || 0.6), 1)),
    reason: String(candidate.reason || `${from} 与 ${to} 存在候选知识关系`).trim()
  };
}

function ensureKnowledgeConcepts(concepts = [], names = []) {
  const byName = new Map((concepts || []).map((concept) => [concept.name, {
    name: concept.name,
    terms: Array.isArray(concept.terms) ? concept.terms : [concept.name].filter(Boolean)
  }]));
  for (const name of names) {
    const safeName = String(name || "").trim();
    if (!safeName || byName.has(safeName)) continue;
    byName.set(safeName, { name: safeName, terms: [safeName] });
  }
  return Array.from(byName.values());
}

module.exports = {
  loadKnowledgeBase,
  writeKnowledgeBase,
  normalizeKnowledgeBase,
  normalizeKnowledgeRelation,
  ensureKnowledgeConcepts
};
