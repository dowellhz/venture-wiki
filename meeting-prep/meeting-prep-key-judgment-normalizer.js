"use strict";

const CONFIDENCE_LEVELS = new Set(["high", "medium", "low"]);

function normalizeKeyJudgments(value) {
  const items = collectJudgmentItems(value)
    .map(({ item, inference }) => normalizeJudgmentItem(item, { inference }))
    .filter(Boolean);
  return {
    items: [...new Map(items.map((item) => [judgmentKey(item), item])).values()]
  };
}

function collectJudgmentItems(value) {
  if (Array.isArray(value)) return value.map((item) => ({ item }));
  if (!value || typeof value !== "object") return value ? [{ item: value }] : [];
  if (Array.isArray(value.items)) return value.items.map((item) => ({ item }));
  const grouped = [
    ...asArray(value.facts).map((item) => ({ item, inference: false })),
    ...asArray(value.inferences).map((item) => ({ item, inference: true })),
    ...asArray(value.risks).map((item) => ({ item })),
    ...asArray(value.opportunities).map((item) => ({ item })),
    ...asArray(value.summary).map((item) => ({ item }))
  ];
  if (grouped.length) return grouped;
  return hasJudgmentText(value) ? [{ item: value }] : [];
}

function normalizeJudgmentItem(value, options = {}) {
  if (isScalar(value)) {
    const text = String(value || "").trim();
    return text ? { text } : null;
  }
  if (!value || typeof value !== "object") return null;
  const text = firstText(value.text, value.judgment, value.claim, value.conclusion, value.summary);
  if (!text) return null;
  const confidence = normalizeConfidence(value.confidence);
  return compactObject({
    text,
    domain: firstText(value.domain, value.section),
    confidence: confidence.score,
    confidenceLevel: confidence.level,
    sourceIds: stringArray(value.sourceIds),
    inference: options.inference === undefined ? Boolean(value.inference) : options.inference
  });
}

function normalizeConfidence(value) {
  const candidate = String(value ?? "").trim().toLowerCase();
  if (CONFIDENCE_LEVELS.has(candidate)) return { score: null, level: candidate };
  const score = Number(value);
  return Number.isFinite(score)
    ? { score: Math.max(0, Math.min(1, score)), level: "" }
    : { score: null, level: "" };
}

function judgmentKey(item) {
  return [item.text, item.domain || "", item.inference ? "1" : "0"].join("|");
}

function hasJudgmentText(value) {
  return Boolean(firstText(value.text, value.judgment, value.claim, value.conclusion, value.summary));
}

function firstText(...values) {
  return values.map((value) => String(value || "").trim()).find(Boolean) || "";
}

function stringArray(value) {
  return [...new Set(asArray(value).map((item) => String(item || "").trim()).filter(Boolean))];
}

function asArray(value) {
  return Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value];
}

function isScalar(value) {
  return ["string", "number", "boolean"].includes(typeof value);
}

function compactObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => (
    item !== null
    && item !== undefined
    && item !== ""
    && (!Array.isArray(item) || item.length)
  )));
}

module.exports = {
  normalizeKeyJudgments
};
