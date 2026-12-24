"use strict";

const { modelServiceFailure, serviceWait } = require("../shared/radar-service-recovery.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");

const US_COMPANY_ENRICHMENT_SCHEMA_VERSION = 2;
const US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION = 5;

function applyCandidateEnrichmentCheckpoint(candidate = {}, checkpoint = null) {
  if (!checkpoint || typeof checkpoint !== "object") return candidate;
  return {
    ...candidate,
    searchStrategyVersion: checkpoint.searchStrategyVersion || candidate.searchStrategyVersion,
    enrichmentQueries: Array.isArray(checkpoint.enrichmentQueries)
      ? checkpoint.enrichmentQueries
      : candidate.enrichmentQueries,
    enrichmentProviders: Array.isArray(checkpoint.enrichmentProviders)
      ? checkpoint.enrichmentProviders
      : candidate.enrichmentProviders,
    sourceAcquisition: checkpoint.sourceAcquisition || candidate.sourceAcquisition,
    sourceCorrection: checkpoint.sourceCorrection || candidate.sourceCorrection,
    sourceCorrectionHistory: Array.isArray(checkpoint.sourceCorrectionHistory)
      ? checkpoint.sourceCorrectionHistory
      : candidate.sourceCorrectionHistory,
    enrichmentCheckpoint: {
      stage: checkpoint.stage || "",
      checkpointAt: checkpoint.checkpointAt || "",
      discovered: Number(checkpoint.sourceAcquisition?.discovered || 0),
      fetched: Number(checkpoint.sourceAcquisition?.fetched || 0),
      evidenceAccepted: Number(checkpoint.sourceAcquisition?.evidenceAccepted || 0)
    }
  };
}

function startCandidateEnrichment(candidate = {}, { now = new Date().toISOString(), runId = "" } = {}) {
  return {
    ...candidate,
    ...(hasPendingEvidenceRefresh(candidate) ? { evidenceRefresh: { ...candidate.evidenceRefresh, startedAt: now } } : {}),
    enrichmentStatus: "running",
    enrichmentStartedAt: now,
    enrichmentRunId: runId,
    enrichmentAttempts: Number(candidate.enrichmentAttempts || 0) + 1,
    enrichmentError: "",
    enrichmentNextRetryAt: "",
    updatedAt: now
  };
}

function completeCandidateEnrichment(candidate = {}, { now = new Date().toISOString() } = {}) {
  return {
    ...candidate,
    enrichmentStatus: "succeeded",
    enrichmentServiceWait: null,
    enrichmentSchemaVersion: US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
    enrichmentCompletedAt: now,
    enrichmentStartedAt: "",
    enrichmentRunId: "",
    enrichmentError: "",
    enrichmentFailureCategory: "",
    enrichmentFailedAt: "",
    enrichmentNextRetryAt: "",
    updatedAt: candidate.updatedAt || now
  };
}

function markCandidateEntityAmbiguous(candidate = {}, {
  now = new Date().toISOString(),
  issue = "实体匹配存在多个候选，需要补充官网或别名证据。"
} = {}) {
  return {
    ...candidate,
    status: "enriched",
    verificationIssues: [...new Set([...(candidate.verificationIssues || []), issue].filter(Boolean))],
    updatedAt: now
  };
}

function failCandidateEnrichment(candidate = {}, error, {
  now = new Date().toISOString(),
  maxAttempts = 2,
  retryDelayMs = 5 * 60 * 1000
} = {}) {
  const attempts = Number(candidate.enrichmentAttempts || 0);
  const code = modelServiceFailure(error);
  if (code) {
    const wait = serviceWait(candidate.enrichmentServiceWait, code, now);
    return {
      ...recoverInterruptedCandidateEnrichment(candidate, error, { now }),
      status: candidate.status === "evidence_pending" ? candidate.status : wait.exhausted ? "failed" : "enrichment_pending",
      enrichmentServiceWait: wait, enrichmentFailureCategory: "model_service",
      enrichmentNextRetryAt: wait.nextRetryAt
    };
  }
  const evidenceRefreshFailed = candidate.status === "evidence_pending" && candidate.evidenceRefresh?.startedAt
    && candidate.evidenceRefresh.startedAt === candidate.enrichmentStartedAt;
  const retryable = !evidenceRefreshFailed && attempts < Math.max(1, Number(maxAttempts || 2));
  return {
    ...candidate,
    status: evidenceRefreshFailed ? "evidence_pending" : retryable ? "enrichment_pending" : "failed",
    ...(evidenceRefreshFailed ? {
      evidencePendingReason: appendRetryExhaustedReason("新来源定向复审未完成，已保留已有材料。")
    } : {}),
    enrichmentStatus: "failed",
    enrichmentError: error?.message || String(error || "US radar 整理失败"),
    enrichmentFailureCategory: isTimeoutError(error) ? "timeout" : "enrichment_error",
    enrichmentFailedAt: now,
    enrichmentStartedAt: "",
    enrichmentRunId: "",
    enrichmentNextRetryAt: retryable ? new Date(Date.parse(now) + retryDelayMs).toISOString() : "",
    updatedAt: now
  };
}

function recoverInterruptedCandidateEnrichment(candidate = {}, error, {
  now = new Date().toISOString()
} = {}) {
  return {
    ...candidate,
    status: "enrichment_pending",
    enrichmentStatus: "failed",
    enrichmentAttempts: Math.max(0, Number(candidate.enrichmentAttempts || 0) - 1),
    enrichmentError: error?.message || String(error || "US radar 整理中断"),
    enrichmentFailureCategory: "interrupted",
    enrichmentFailedAt: now,
    enrichmentStartedAt: "",
    enrichmentRunId: "",
    enrichmentNextRetryAt: now,
    updatedAt: now
  };
}

function isCandidateEnrichmentOutdated(candidate = {}) {
  if (Number(candidate.enrichmentSchemaVersion || 0) < US_COMPANY_ENRICHMENT_SCHEMA_VERSION) return true;
  const assessment = candidate.positioningAssessment || candidate.aiNormalization?.positioningAssessment;
  return !assessment?.kind;
}

function isRetryDue(candidate = {}, nowMs = Date.now()) {
  const retryAt = Date.parse(candidate.enrichmentNextRetryAt || "");
  return !Number.isFinite(retryAt) || retryAt <= nowMs;
}

function hasRetryableEvidenceHold(candidate = {}) {
  const missing = resolveCandidateDecision(candidate)?.missing || [];
  return (Array.isArray(missing) ? missing : []).some((item) => (
    /独立来源|融资字段|公司定位|强来源|实体不匹配|非目标公司/.test(String(item || ""))
  ));
}

function hasPendingEvidenceRefresh(candidate = {}) {
  return Boolean(candidate.evidenceRefresh?.sourceUrl && !candidate.evidenceRefresh.startedAt);
}

function shouldDeferExhaustedCandidate(candidate = {}, config = {}, nowMs = Date.now()) {
  if (!hasRetryableEvidenceHold(candidate)) return false;
  if (candidate.publishedEntryId || candidate.publishedUsCompanyId || candidate.linkedEntryId) return false;
  if (/^archived/.test(String(candidate.status || ""))) return false;
  if (candidate.status === "evidence_pending") return false;
  const maxAttempts = Math.max(1, Number(config.maxEnrichmentAttempts || 2));
  const decision = resolveCandidateDecision(candidate);
  const sourceRetriesExhausted = Number(candidate.sourceGateRetryCount || 0) >= 2
    && (Array.isArray(decision?.missing) ? decision.missing : []).some((item) => /独立来源/.test(String(item || "")));
  if (Number(candidate.enrichmentAttempts || 0) < maxAttempts && !sourceRetriesExhausted) return false;
  const configuredRetentionDays = Number(config.lowConfidenceRetentionDays ?? 3);
  const retentionDays = Number.isFinite(configuredRetentionDays)
    ? Math.max(0, configuredRetentionDays)
    : 3;
  const lastAttemptMs = Date.parse(candidate.enrichmentCompletedAt || candidate.enrichmentFailedAt || candidate.updatedAt || "");
  return Number.isFinite(lastAttemptMs) && nowMs - lastAttemptMs >= retentionDays * 24 * 60 * 60 * 1000;
}

function deferCandidateForEvidence(candidate = {}, {
  now = new Date().toISOString(),
  reason = "",
  immediate = false,
  maxAttempts = 2
} = {}) {
  const missing = resolveCandidateDecision(candidate)?.missing || [];
  const evidenceRetryCount = Number(candidate.evidenceRetryCount || 0) + 1;
  const retryExhausted = isEvidenceRetryBudgetExhausted({
    ...candidate,
    evidenceRetryCount
  }, { maxEnrichmentAttempts: maxAttempts });
  const retryDelayDays = [1, 3, 7][Math.min(evidenceRetryCount - 1, 2)];
  const retryAt = retryExhausted
    ? ""
    : immediate
    ? now
    : new Date(Date.parse(now) + retryDelayDays * 24 * 60 * 60 * 1000).toISOString();
  const pendingReason = reason
    || `当前证据不足：${(Array.isArray(missing) ? missing : []).slice(0, 4).join("、") || "未通过入库门禁"}`;
  return {
    ...candidate,
    status: "evidence_pending",
    archiveReason: "",
    archivedAt: "",
    evidencePendingReason: retryExhausted
      ? appendRetryExhaustedReason(pendingReason)
      : pendingReason,
    evidenceRetryCount,
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
    evidenceNextRetryAt: retryAt,
    evidenceRetryExhaustedAt: retryExhausted ? candidate.evidenceRetryExhaustedAt || now : "",
    evidenceDeferredAt: now,
    updatedAt: now,
    automationAppliedAt: now
  };
}

function clearCandidateEvidenceDeferral(candidate = {}) {
  if (!candidate.evidencePendingReason
    && !candidate.evidenceNextRetryAt
    && !candidate.evidenceDeferredAt
    && !candidate.evidenceRetryExhaustedAt) return candidate;
  return {
    ...candidate,
    evidencePendingReason: "",
    evidenceNextRetryAt: "",
    evidenceDeferredAt: "",
    evidenceRetryExhaustedAt: ""
  };
}

function isEvidenceRetryBudgetExhausted(candidate = {}, config = {}) {
  const maxAttempts = Math.max(1, Number(config.maxEnrichmentAttempts || 2));
  return Number(candidate.enrichmentAttempts || 0) >= maxAttempts
    || Number(candidate.evidenceRetryCount || 0) >= maxAttempts;
}

function finalizeEvidenceRetryBudget(candidate = {}, config = {}, now = new Date().toISOString()) {
  if (candidate.status !== "evidence_pending" || hasPendingEvidenceRefresh(candidate)
    || !isEvidenceRetryBudgetExhausted(candidate, config)) return candidate;
  if (candidate.evidenceRetryExhaustedAt && !candidate.evidenceNextRetryAt) return candidate;
  return {
    ...candidate,
    evidencePendingReason: appendRetryExhaustedReason(candidate.evidencePendingReason || "当前证据不足"),
    evidenceNextRetryAt: "",
    evidenceRetryExhaustedAt: candidate.evidenceRetryExhaustedAt || now,
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
    updatedAt: now
  };
}

function appendRetryExhaustedReason(reason = "") {
  const suffix = "自动补证预算已用尽，已保留当前最佳内容；可补充来源后手动重试。";
  const clean = String(reason || "").replace(/\s+/g, " ").trim();
  return clean.includes("自动补证预算已用尽") ? clean : `${clean}${clean ? "；" : ""}${suffix}`;
}

function isTimeoutError(error) {
  return error?.name === "AbortError" || /timeout|timed out|超时/i.test(String(error?.message || error || ""));
}

module.exports = {
  US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
  US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
  applyCandidateEnrichmentCheckpoint,
  clearCandidateEvidenceDeferral,
  completeCandidateEnrichment,
  deferCandidateForEvidence,
  failCandidateEnrichment,
  finalizeEvidenceRetryBudget,
  hasPendingEvidenceRefresh,
  hasRetryableEvidenceHold,
  isEvidenceRetryBudgetExhausted,
  isCandidateEnrichmentOutdated,
  isRetryDue,
  markCandidateEntityAmbiguous,
  recoverInterruptedCandidateEnrichment,
  shouldDeferExhaustedCandidate,
  startCandidateEnrichment
};
