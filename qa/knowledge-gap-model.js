"use strict";

const { createHash } = require("node:crypto");

const KNOWLEDGE_GAP_REPEAT_THRESHOLD = 3;

function buildKnowledgeGapFromQaAudit(detail = {}, { id, now } = {}) {
  const normalized = normalizeQaGapInput(detail);
  if (!isActionableQaGap(normalized)) return null;
  const fingerprint = buildKnowledgeGapFingerprint(normalized);
  const observedAt = typeof now === "function" ? now() : new Date().toISOString();
  return {
    id: typeof id === "function" ? id("knowledge_gap") : `knowledge_gap_${fingerprint.slice(0, 24)}`,
    fingerprint,
    kind: "qa_evidence_gap",
    status: "open",
    severity: normalized.requiresExternalEvidence || normalized.coverage === 0 ? "high" : "medium",
    entryId: normalized.entryId,
    question: normalized.question,
    intents: normalized.intents,
    evidenceRequirements: normalized.expectedEvidence,
    missingEvidence: normalized.missingEvidence,
    triggerReason: classifyGapReason(normalized),
    nextAction: "research_evidence",
    occurrences: 1,
    automaticAttempts: 0,
    escalationLevel: "none",
    firstSeenAt: observedAt,
    lastSeenAt: observedAt,
    nextActionAt: observedAt,
    data: {
      coverage: normalized.coverage,
      warnings: normalized.warnings,
      contextCount: normalized.contextCount,
      citationCount: normalized.citationCount,
      engine: normalized.engine
    }
  };
}

function normalizeQaGapInput(detail = {}) {
  return {
    question: normalizeText(detail.question).slice(0, 1000),
    entryId: normalizeText(detail.entryId).slice(0, 160),
    intents: uniqueStrings(detail.intents).sort(),
    expectedEvidence: uniqueStrings(detail.expectedEvidence),
    missingEvidence: uniqueStrings(detail.missingEvidence),
    warnings: uniqueStrings(detail.warnings),
    coverage: clampCoverage(detail.coverage),
    contextCount: Math.max(0, Number(detail.contexts || detail.contextCount || 0)),
    citationCount: Math.max(0, Number(detail.citations || detail.citationCount || 0)),
    engine: normalizeText(detail.engine).slice(0, 120),
    requiresExternalEvidence: Boolean(detail.requiresExternalEvidence)
  };
}

function isActionableQaGap(input = {}) {
  if (!input.question) return false;
  if (input.requiresExternalEvidence && input.citationCount === 0) return true;
  if (input.contextCount === 0) return true;
  if (input.missingEvidence.length) return true;
  return input.coverage < 0.5;
}

function buildKnowledgeGapFingerprint(input = {}) {
  const key = [
    input.entryId || "global",
    uniqueStrings(input.intents).sort().join(",") || "general",
    uniqueStrings(input.missingEvidence).sort().join(",") || "no_explicit_slot",
    normalizeQuestionKey(input.question)
  ].join("|");
  return createHash("sha256").update(key).digest("hex");
}

function classifyGapReason(input = {}) {
  if (input.requiresExternalEvidence && input.citationCount === 0) return "external_evidence_missing";
  if (input.contextCount === 0) return "retrieval_empty";
  if (input.missingEvidence.length) return "evidence_coverage_gap";
  if (input.citationCount === 0) return "citation_gap";
  return "low_answer_coverage";
}

function normalizeQuestionKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[，。！？、,.!?;；:："'“”‘’（）()\[\]{}]/g, "")
    .replace(/\s+/g, "")
    .slice(0, 500);
}

function uniqueStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map(normalizeText)
    .filter(Boolean)));
}

function clampCoverage(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  KNOWLEDGE_GAP_REPEAT_THRESHOLD,
  buildKnowledgeGapFingerprint,
  buildKnowledgeGapFromQaAudit,
  classifyGapReason,
  isActionableQaGap,
  normalizeQaGapInput
};
