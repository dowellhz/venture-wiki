"use strict";

const SCORE_FIELDS = Object.freeze([
  "novelty",
  "reasoningCompleteness",
  "investmentRelevance",
  "crossEventSynthesis",
  "falsifiability"
]);

function normalizeFinancingReportInsightQuality(value = {}, { eventCount = 0 } = {}) {
  if (!isInsightQualityPayload(value)) return unavailableFinancingReportInsightQuality();
  const scores = Object.fromEntries(SCORE_FIELDS.map((field) => [field, normalizeScore(value[field])]));
  const calculatedOverall = Object.values(scores).reduce((sum, score) => sum + score, 0) / SCORE_FIELDS.length;
  const overall = normalizeScore(value.overall, calculatedOverall);
  const insightCount = Math.max(0, Math.min(20, Math.floor(Number(value.insightCount) || 0)));
  const expectedMinimum = eventCount > 0
    ? Math.min(3, Math.max(1, Math.floor(Number(eventCount) / 2)))
    : 0;
  const needsEnhancement = insightCount < expectedMinimum || overall < 3;
  const warnings = uniqueStrings([
    ...normalizeMessages(value.warnings),
    ...(insightCount < expectedMinimum ? [`有效 insight 仅 ${insightCount} 条，建议增强到至少 ${expectedMinimum} 条`] : []),
    ...(overall < 3 ? ["insight 综合评分低于 3/5，建议补强推理链或证伪条件"] : [])
  ]);
  return {
    available: true,
    insightCount,
    ...scores,
    overall,
    strengths: normalizeMessages(value.strengths),
    warnings,
    needsEnhancement
  };
}

function unavailableFinancingReportInsightQuality() {
  return {
    available: false,
    insightCount: 0,
    novelty: 0,
    reasoningCompleteness: 0,
    investmentRelevance: 0,
    crossEventSynthesis: 0,
    falsifiability: 0,
    overall: 0,
    strengths: [],
    warnings: [],
    needsEnhancement: false
  };
}

function isInsightQualityPayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return ["insightCount", "overall", ...SCORE_FIELDS]
    .some((field) => Object.prototype.hasOwnProperty.call(value, field));
}

function normalizeScore(value, fallback = 0) {
  const score = Number(value);
  const normalized = Number.isFinite(score) ? score : Number(fallback);
  return Number(Math.max(0, Math.min(5, normalized || 0)).toFixed(2));
}

function normalizeMessages(values = []) {
  return (Array.isArray(values) ? values : [])
    .map((value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 10);
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

module.exports = {
  normalizeFinancingReportInsightQuality,
  unavailableFinancingReportInsightQuality
};
