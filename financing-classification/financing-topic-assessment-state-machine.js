"use strict";

const DECISIONS = Object.freeze(["included", "excluded", "uncertain"]);

function createFinancingTopicAssessmentStateMachine({ now = () => new Date().toISOString() } = {}) {
  function transition(current = {}, command = {}) {
    const type = String(command.type || "").trim();
    if (!["include", "exclude", "defer"].includes(type)) {
      throw new TypeError(`Unsupported financing topic assessment transition: ${type || "empty"}`);
    }
    const decision = type === "include" ? "included" : type === "exclude" ? "excluded" : "uncertain";
    return Object.freeze({
      ...current,
      decision,
      included: decision === "included",
      confidence: clampConfidence(command.confidence),
      method: String(command.method || current.method || "unresolved").trim(),
      reason: compact(command.reason || current.reason, 280),
      evidence: normalizeEvidence(command.evidence || current.evidence),
      requiresManualReview: Boolean(command.requiresManualReview),
      assessedAt: String(command.assessedAt || now()).trim()
    });
  }

  return { transition };
}

function assertFinancingTopicDecision(value) {
  const decision = String(value || "").trim();
  if (!DECISIONS.includes(decision)) throw new TypeError(`Invalid financing topic decision: ${decision || "empty"}`);
  return decision;
}

function normalizeEvidence(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => compact(value, 180))
    .filter(Boolean))).slice(0, 6);
}

function compact(value = "", maxLength = 280) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  DECISIONS,
  assertFinancingTopicDecision,
  createFinancingTopicAssessmentStateMachine
};
