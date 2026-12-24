"use strict";

const { getPredicateDefinition } = require("./relation-predicate-registry.js");

function normalizeExtractedRelations(value = {}, material = {}) {
  const sections = material.sections && typeof material.sections === "object" ? material.sections : {};
  const relations = Array.isArray(value.relations) ? value.relations : [];
  const normalized = [];
  for (const item of relations.slice(0, 60)) {
    const predicate = String(item?.predicate || "").trim();
    const definition = getPredicateDefinition(predicate);
    if (!definition?.allowsAiExtraction) continue;
    const objectLabel = cleanText(item.objectLabel, 160);
    const section = cleanText(item.section, 120);
    const quote = cleanText(item.quote, 500);
    const sectionBody = cleanText(sections[section], Number.MAX_SAFE_INTEGER);
    if (!objectLabel || !section || !quote || !sectionBody.includes(quote)) continue;
    normalized.push({
      predicate,
      objectLabel,
      section,
      quote,
      confidence: normalizeConfidence(item.confidence),
      reason: cleanText(item.reason, 300)
    });
  }
  return dedupeRelations(normalized);
}

function dedupeRelations(relations = []) {
  const seen = new Set();
  return relations.filter((item) => {
    const key = `${item.predicate}:${item.objectLabel.toLocaleLowerCase("zh-Hans-CN")}:${item.section}:${item.quote}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cleanText(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  normalizeExtractedRelations
};
