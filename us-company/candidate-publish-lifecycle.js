"use strict";

const { modelServiceFailure, serviceWait } = require("../shared/radar-service-recovery.js");

const US_COMPANY_PUBLISH_RETRY_POLICY_VERSION = 1;
const DEFAULT_MAX_PUBLISH_ATTEMPTS = 2;
const DEFAULT_PUBLISH_RETRY_DELAY_MS = 30 * 60 * 1000;

function isCandidatePublishRetryDue(candidate = {}, config = {}, nowMs = Date.now()) {
  if (String(candidate.ingestStatus || "") !== "failed") return true;
  if (candidate.publishServiceWait) {
    return !candidate.publishServiceWait.exhausted && Date.parse(candidate.publishServiceWait.nextRetryAt) <= nowMs;
  }
  if (isCandidatePublishRetryBudgetExhausted(candidate, config)) return Boolean(publishRecoveryReason(candidate, config, nowMs));
  const retryAt = Date.parse(candidate.ingestNextRetryAt || "");
  return !Number.isFinite(retryAt) || retryAt <= nowMs;
}

function isCandidatePublishRetryBudgetExhausted(candidate = {}, config = {}) {
  return Number(candidate.ingestAttempts || 0) >= maxPublishAttempts(config);
}

function publishRecoveryReason(candidate, config, nowMs) {
  const checkpoint = candidate.publishCheckpoint;
  const failedAt = Date.parse(candidate.ingestRetryExhaustedAt || "");
  if (checkpoint?.status !== "retry_exhausted"
    || !Number.isFinite(failedAt) || failedAt + publishRetryDelayMs(config) > nowMs) return "";
  if (checkpoint.checkpointId && !candidate.checkpointRecovery && (
    candidate.ingestError === "Coordination lease lost" || candidate.ingestError === "Pipeline lease lost"
    || (candidate.publishRecovery && candidate.ingestError === "逐字段生成未返回有效字段"))) return "checkpoint_resume";
  if (candidate.publishRecovery) return "";
  if (candidate.ingestError === "timeout exceeded when trying to connect") return "connection_timeout";
  if (checkpoint.checkpointId && candidate.ingestError === "逐字段生成未返回有效字段") return "empty_profile_checkpoint";
  return "";
}

function startCandidatePublishAttempt(candidate = {}, config = {}, now = new Date().toISOString()) {
  const attempt = Number(candidate.ingestAttempts || 0) + 1;
  const maxAttempts = maxPublishAttempts(config);
  const recoveryReason = !candidate.publishServiceWait && isCandidatePublishRetryBudgetExhausted(candidate, config)
    ? publishRecoveryReason(candidate, config, Date.parse(now))
    : "";
  return {
    ...(recoveryReason === "checkpoint_resume" ? { checkpointRecovery: { startedAt: now } }
      : recoveryReason ? { publishRecovery: { reason: recoveryReason, startedAt: now } } : {}),
    ingestStatus: "running",
    ingestError: "",
    ingestAttempts: attempt,
    ingestStartedAt: now,
    ingestLastAttemptAt: now,
    ingestNextRetryAt: "",
    ingestRetryExhaustedAt: "",
    publishCheckpoint: buildCheckpoint(candidate, {
      status: "running",
      attempt,
      maxAttempts,
      startedAt: now,
      updatedAt: now,
      completedSteps: completedReusableSteps(candidate),
      nextStep: "generate_complex_profile"
    })
  };
}

function failCandidatePublishAttempt(candidate = {}, error, config = {}, now = new Date().toISOString()) {
  const attempt = Math.max(1, Number(candidate.ingestAttempts || 1));
  const maxAttempts = maxPublishAttempts(config);
  const reason = error?.message || String(error || "发布失败");
  const code = modelServiceFailure(error) || (["Coordination lease lost", "Pipeline lease lost"].includes(reason) ? "lease_lost" : "");
  const wait = code ? serviceWait(candidate.publishServiceWait, code, now) : null;
  const exhausted = wait ? wait.exhausted : attempt >= maxAttempts;
  const retryAt = wait ? wait.nextRetryAt : exhausted
    ? ""
    : new Date(Date.parse(now) + publishRetryDelayMs(config)).toISOString();
  return {
    publishServiceWait: wait,
    ingestStatus: "failed",
    ingestError: reason,
    ingestAttempts: wait ? attempt - 1 : attempt,
    ingestLastAttemptAt: candidate.ingestLastAttemptAt || now,
    ingestNextRetryAt: retryAt,
    ingestRetryExhaustedAt: exhausted ? now : "",
    publishCheckpoint: buildCheckpoint(candidate, {
      status: exhausted ? "retry_exhausted" : "failed",
      attempt,
      maxAttempts,
      startedAt: candidate.ingestStartedAt || now,
      failedAt: now,
      updatedAt: now,
      completedSteps: completedReusableSteps(candidate),
      error: reason,
      checkpointId: error?.checkpointId || candidate.publishCheckpoint?.checkpointId || "",
      retainedDraft: Boolean(error?.retainedDraft || candidate.publishCheckpoint?.retainedDraft),
      nextStep: error?.nextStep || (exhausted ? "manual_retry" : "generate_complex_profile"),
      nextRetryAt: retryAt
    })
  };
}

function completeCandidatePublishAttempt(candidate = {}, companyId = "", config = {}, now = new Date().toISOString()) {
  const attempt = Math.max(1, Number(candidate.ingestAttempts || 1));
  return {
    publishServiceWait: null,
    ingestAttempts: attempt,
    ingestLastAttemptAt: candidate.ingestLastAttemptAt || now,
    ingestNextRetryAt: "",
    ingestRetryExhaustedAt: "",
    publishCheckpoint: buildCheckpoint(candidate, {
      status: "completed",
      attempt,
      maxAttempts: maxPublishAttempts(config),
      startedAt: candidate.ingestStartedAt || now,
      completedAt: now,
      updatedAt: now,
      completedSteps: [...completedReusableSteps(candidate), "complex_profile", "publish"],
      companyId,
      nextStep: ""
    })
  };
}

function buildCheckpoint(candidate, patch) {
  return {
    version: US_COMPANY_PUBLISH_RETRY_POLICY_VERSION,
    candidateId: String(candidate.id || ""),
    inputVersion: String(candidate.updatedAt || candidate.enrichmentCompletedAt || candidate.discoveredAt || ""),
    sourceUrls: collectSourceUrls(candidate),
    ...(candidate.publishCheckpoint?.checkpointId ? { checkpointId: candidate.publishCheckpoint.checkpointId } : {}),
    ...(candidate.publishCheckpoint?.retainedDraft ? { retainedDraft: true } : {}),
    ...patch
  };
}

function completedReusableSteps(candidate = {}) {
  const steps = Array.isArray(candidate.publishCheckpoint?.completedSteps)
    ? candidate.publishCheckpoint.completedSteps
      .map((step) => String(step || "").trim())
      .filter(Boolean)
    : [];
  if (candidate.enrichmentStatus === "succeeded" || candidate.enrichmentStatus === "completed") steps.push("enrichment");
  if (collectSourceUrls(candidate).length) steps.push("source_collection");
  return Array.from(new Set(steps));
}

function collectSourceUrls(candidate = {}) {
  return Array.from(new Set([
    candidate.sourceUrl,
    ...(Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : []),
    ...(Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials.map((item) => item?.url || item?.sourceUrl) : []),
    ...(Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence.map((item) => item?.sourceUrl || item?.url) : [])
  ].map((value) => String(value || "").trim()).filter(Boolean))).slice(0, 50);
}

function maxPublishAttempts(config = {}) {
  return boundedNumber(config.maxPublishAttempts, DEFAULT_MAX_PUBLISH_ATTEMPTS, 1, 5);
}

function publishRetryDelayMs(config = {}) {
  const seconds = boundedNumber(config.publishRetryDelaySeconds, DEFAULT_PUBLISH_RETRY_DELAY_MS / 1000, 60, 86_400);
  return seconds * 1000;
}

function boundedNumber(value, fallback, min, max) {
  const parsed = Number(value);
  const number = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(max, Math.max(min, number));
}

module.exports = {
  DEFAULT_MAX_PUBLISH_ATTEMPTS,
  DEFAULT_PUBLISH_RETRY_DELAY_MS,
  US_COMPANY_PUBLISH_RETRY_POLICY_VERSION,
  completeCandidatePublishAttempt,
  failCandidatePublishAttempt,
  isCandidatePublishRetryBudgetExhausted,
  isCandidatePublishRetryDue,
  startCandidatePublishAttempt
};
