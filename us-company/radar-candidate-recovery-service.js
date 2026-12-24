"use strict";

const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const { deferCandidateForEvidence } = require("./candidate-enrichment-lifecycle.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const { evaluateUsCompanyCandidate } = require("./decision-service.js");
const { isVerifiedInvalidSourceCorrection } = require("./source-correction-gate-service.js");
const { resolveTargetOperatingCompany } = require("./target-operating-company-classification.js");
const { isCandidateEntityAutomationBlocked } = require("./candidate-workflow-service.js");

function recoverRadarCandidates(candidates = [], config = {}, now = new Date().toISOString()) {
  const insufficientEvidenceRecoveredIds = [];
  const legacyOverseasRecoveredIds = [];
  const recoveredCandidates = candidates.map((candidate) => {
    const evidenceRecovered = recoverInsufficientEvidenceCandidate(candidate, now, config);
    if (evidenceRecovered !== candidate) insufficientEvidenceRecoveredIds.push(candidate.id);
    const overseasRecovered = recoverLegacyOverseasCandidate(evidenceRecovered, config);
    if (overseasRecovered !== evidenceRecovered) legacyOverseasRecoveredIds.push(candidate.id);
    return overseasRecovered;
  });
  return {
    candidates: recoveredCandidates,
    insufficientEvidenceRecoveredIds,
    legacyOverseasRecoveredIds,
    recoveredIds: Array.from(new Set([
      ...insufficientEvidenceRecoveredIds,
      ...legacyOverseasRecoveredIds
    ]))
  };
}

function recoverInsufficientEvidenceCandidate(candidate = {}, now = new Date().toISOString(), config = {}) {
  if (isCandidateEntityAutomationBlocked(candidate)) return candidate;
  const recoverableLegacyArchive = candidate.status === "archived_low_confidence"
    && !isHighConfidenceChinaCompany(candidate)
    && !isVerifiedInvalidSourceCorrection(candidate.sourceCorrection)
    && candidate.sourceCorrection?.terminalAction !== "archive_invalid"
    && (hasLegacyEvidenceArchiveReason(candidate) || hasOnlyRecoverableEvidenceGaps(candidate));
  if (candidate.status !== "archived_insufficient_evidence" && !recoverableLegacyArchive) return candidate;
  return deferCandidateForEvidence({
    ...candidate,
    archiveReason: "",
    archivedAt: "",
    sourceGateRetryCount: 0,
    enrichmentAttempts: 0,
    evidenceRetryCount: 0,
    evidenceRetryExhaustedAt: ""
  }, {
    now,
    reason: "历史证据不足归档已恢复，等待新的搜索策略或来源重新处理。",
    immediate: true,
    maxAttempts: config.maxEnrichmentAttempts
  });
}

function hasLegacyEvidenceArchiveReason(candidate = {}) {
  return [
    "自动抓取失败：",
    "未通过自动入库门禁：",
    "自动处理后可信度不足"
  ].some((prefix) => String(candidate.archiveReason || "").startsWith(prefix));
}

function hasOnlyRecoverableEvidenceGaps(candidate = {}) {
  const missing = resolveCandidateDecision(candidate)?.missing;
  return Array.isArray(missing) && missing.length > 0 && missing.every((item) => (
    /独立来源|强来源|融资字段|公司定位|置信度/.test(String(item || ""))
  ));
}

function recoverLegacyOverseasCandidate(candidate = {}, config = {}) {
  if (isCandidateEntityAutomationBlocked(candidate)) return candidate;
  const ai = candidate.aiNormalization && typeof candidate.aiNormalization === "object"
    ? candidate.aiNormalization
    : null;
  if (candidate.status !== "archived_low_confidence"
    || candidate.failureCategory !== "not_target_company"
    || !ai
    || typeof ai.isTargetOperatingCompany === "boolean"
    || ai.isUsCompany !== false
    || !resolveTargetOperatingCompany(ai)) {
    return candidate;
  }
  const recovered = {
    ...candidate,
    status: "enriched",
    failureCategory: "",
    enrichmentError: "",
    archiveReason: "",
    archivedAt: "",
    aiNormalization: {
      ...ai,
      isTargetOperatingCompany: true,
      isUsCompany: true
    }
  };
  const evaluation = evaluateUsCompanyCandidate(recovered, config);
  if (!evaluation.decision.passed) return candidate;
  return {
    ...recovered,
    status: evaluation.status,
    automationDecision: evaluation.decision,
    decisions: [evaluation.decision, ...(candidate.decisions || [])].slice(0, 20)
  };
}

module.exports = {
  recoverInsufficientEvidenceCandidate,
  recoverLegacyOverseasCandidate,
  recoverRadarCandidates
};
