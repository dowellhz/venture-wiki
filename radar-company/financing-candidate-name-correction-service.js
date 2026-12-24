"use strict";

const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const { createAuditRecorder } = require("../shared/service-decorators.js");
const { applyFinancingIngestReopenBudget } = require("./financing-ingest-attempt-budget.js");
const { buildCandidateBudgetWait, isCandidateModelBudgetFailure } = require("./financing-candidate-budget-wait-policy.js");
const {
  candidateKey,
  inspectAutoIngestCandidateName,
  inspectCandidateSubjectConsistency,
  normalizeCompanyName
} = require("./auto-ingest-utils.js");

const DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS = 3;
const DEFAULT_NAME_CORRECTION_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;

function createFinancingCandidateNameCorrectionService({
  correctCandidateName,
  persistCandidate,
  workCoordinator = null,
  prepareBudget = null,
  appendAuditEvent,
  now = () => new Date()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function repairFailedCandidateNames(state = {}, config = {}) {
    return repairCandidateNames(state, config, (candidate) => (
      isNameCorrectionCandidate(candidate, config, now().getTime())
    ));
  }

  async function verifyPendingCandidateNames(state = {}, config = {}) {
    return repairCandidateNames(state, config, (candidate) => (
      isPendingNameVerificationCandidate(candidate, config, now().getTime())
    ));
  }

  async function repairCandidateNames(state, config, predicate) {
    if (config.autoIngestNameCorrectionEnabled === false) return state;
    if (typeof correctCandidateName !== "function") return state;
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    const limit = positiveInteger(config.autoIngestNameCorrectionMaxPerRun, 1);
    const targets = candidates.filter(predicate).slice(0, limit);
    if (!targets.length) return state;
    let nextState = state;
    for (const target of targets) {
      const patch = await processTarget(target, config, predicate);
      if (!patch) continue;
      nextState = replaceCandidate(nextState, target, patch, now().toISOString());
      const correction = patch.candidateNameCorrection;
      await audit.record(`financing.radar.candidate_name.${correction.status.replace("-", "_")}`, {
        actor: "融资雷达名称纠错", candidateId: target.id || "", companyName: patch.companyName || "",
        previousName: correction.previousName, confidence: correction.confidence,
        reason: correction.reason, evidence: correction.evidence,
        attempts: correction.attempts, error: correction.error,
        nextRetryAt: correction.nextRetryAt, supersededDraftId: correction.supersededDraftId
      });
    }
    return nextState;
  }

  async function processTarget(target, config, predicate) {
    if (!workCoordinator) {
      const patch = await resolveCandidatePatch(target, config);
      await persistCandidate(target, patch);
      return patch;
    }
    const options = { leaseDurationMs: config.autoIngestCandidateWorkLeaseMs };
    const claimed = await workCoordinator.claimCandidate(target, "correct_name", options);
    if (!claimed.ok) { await recordWorkFailure(target, "claim", claimed.error); return null; }
    if (!claimed.claimed) return null;
    if (!predicate(claimed.claim.candidate)) {
      const released = await workCoordinator.releaseCandidate(claimed.claim, { outcome: "superseded" });
      if (!released.ok) await recordWorkFailure(target, "release", released.error);
      return null;
    }
    const checkpointed = await workCoordinator.checkpointCandidate(claimed.claim, {
      step: "correcting_name", previousName: claimed.claim.candidate.companyName, updatedAt: now().toISOString()
    }, options);
    if (!checkpointed.ok) { await recordWorkFailure(target, "checkpoint", checkpointed.error); return null; }
    const prepared = prepareBudget ? await prepareBudget(checkpointed.claim)
      : { ok: true, claim: checkpointed.claim, context: {} };
    const activeClaim = prepared.claim || checkpointed.claim;
    const candidate = activeClaim.candidate;
    const patch = prepared.ok ? await resolveCandidatePatch(candidate, config, prepared.context)
      : budgetWaitPatch(candidate, prepared, config);
    const budgetWaiting = !prepared.ok || patch.candidateNameCorrection?.budgetWait !== candidate.candidateNameCorrection?.budgetWait;
    const released = await workCoordinator.releaseCandidate(activeClaim, {
      status: "completed", outcome: budgetWaiting ? "model_budget_waiting" : "name_checked", candidatePatch: patch,
      checkpoint: { step: budgetWaiting ? "model_budget_waiting" : "name_checked", updatedAt: now().toISOString() }
    });
    if (!released.ok) {
      await recordWorkFailure(target, "release", released.error);
      return null;
    }
    if (!claimed.durable) await persistCandidate(target, patch);
    return released.claim?.candidate || patch;
  }

  function recordWorkFailure(candidate, step, reason) {
    return audit.record("financing.radar.candidate_name.work_failure", { candidateId: candidate.id, step, reason });
  }

  function budgetWaitPatch(candidate, failure, config) {
    const previous = candidate.candidateNameCorrection || {};
    return { ...candidate, candidateNameCorrection: { ...previous, status: "failed",
      error: failure.error, previousName: candidate.companyName,
      ...buildCandidateBudgetWait(previous.budgetWait, failure, now(),
        positiveInteger(config.autoIngestNameCorrectionRetryDelayMs, DEFAULT_NAME_CORRECTION_RETRY_DELAY_MS))
    } };
  }

  async function resolveCandidatePatch(candidate, config, context = {}) {
    const attempts = Number(candidate.candidateNameCorrection?.attempts || 0) + 1;
    let result;
    try {
      result = await correctCandidateName(candidate, {
        ...context,
        modelCallOperationBudgets: { ...context.modelCallOperationBudgets,
          financing_candidate_name_correction: {
            maxCalls: positiveInteger(config.autoIngestNameCorrectionMaxAttempts, DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS),
            priorCalls: candidate.candidateNameCorrection?.attempts ?? 0
          }
        },
        timeoutMs: positiveInteger(config.autoIngestNameCorrectionTimeoutMs, 30000)
      });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      if (isCandidateModelBudgetFailure(error)) return budgetWaitPatch(candidate, { code: error.code, error: error.message }, config);
      return failedPatch(candidate, attempts, error?.message || error, config);
    }
    if (!result?.ok && isCandidateModelBudgetFailure(result)) return budgetWaitPatch(candidate, result, config);
    if (!result?.ok) return failedPatch(candidate, attempts, result?.error || "名称纠错失败", config);
    if (
      result.decision === "correct"
      && normalizeCompanyName(result.canonicalName) === normalizeCompanyName(candidate.companyName)
    ) {
      result = {
        ...result,
        decision: "unchanged",
        canonicalName: candidate.companyName,
        reason: result.reason || "纠错结果未改变规范公司名"
      };
    }
    if (result.decision === "correct") {
      const inspection = inspectAutoIngestCandidateName({
        ...candidate,
        companyName: result.canonicalName,
        rawCompanyName: result.canonicalName
      });
      if (!inspection.ok) return failedPatch(candidate, attempts, inspection.reason, config);
      const timestamp = now().toISOString();
      const correction = correctionRecord(candidate, result, attempts, "corrected", timestamp);
      return applyFinancingIngestReopenBudget({
        ...candidate,
        companyName: result.canonicalName,
        rawCompanyName: result.canonicalName,
        originalCompanyName: candidate.originalCompanyName || candidate.companyName || "",
        radarCompanyNameNormalized: true,
        companyNameQuality: {
          quality: "repaired",
          reason: "structured-ai-name-correction",
          confidence: result.confidence
        },
        candidateNameCorrection: correction,
        autoIngestStatus: "",
        autoIngestDisposition: "",
        autoIngestFailureCategory: "",
        autoIngestAt: timestamp,
        autoIngestError: "",
        autoIngestJobId: "",
        autoIngestDraftId: "",
        autoIngestNextRetryAt: "",
        autoIngestReviewRecovery: null,
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.REOPEN, { updatedAt: timestamp })
      }, config, timestamp);
    }
    const status = result.decision === "unchanged" ? "verified" : "uncertain";
    const timestamp = now().toISOString();
    const correction = correctionRecord(candidate, result, attempts, status, timestamp);
    if (status === "uncertain") {
      correction.nextRetryAt = nextRetryAt(config);
    }
    return { ...candidate, candidateNameCorrection: correction };
  }

  async function failedPatch(candidate, attempts, error, config) {
    const maxAttempts = positiveInteger(config.autoIngestNameCorrectionMaxAttempts, DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS);
    const exhausted = attempts >= maxAttempts;
    const patch = {
      ...candidate,
      candidateNameCorrection: {
        ...candidate.candidateNameCorrection,
        version: 1,
        status: exhausted ? "needs-review" : "failed",
        attempts,
        error: String(error || "名称纠错失败"),
        updatedAt: now().toISOString(),
        nextRetryAt: exhausted ? "" : nextRetryAt(config),
        previousName: candidate.companyName || "",
        supersededDraftId: candidate.autoIngestDraftId || ""
      }
    };
    return patch;
  }

  function nextRetryAt(config) {
    const delayMs = positiveInteger(config.autoIngestNameCorrectionRetryDelayMs, DEFAULT_NAME_CORRECTION_RETRY_DELAY_MS);
    return new Date(now().getTime() + delayMs).toISOString();
  }

  return { repairFailedCandidateNames, verifyPendingCandidateNames };
}

function isNameCorrectionCandidate(candidate = {}, config = {}, currentTimeMs = Date.now()) {
  if (candidate.autoIngestStatus !== "failed" || candidate.entryId || candidate.autoIngestEntryId) return false;
  if (candidate.status === "已归档" || candidate.archivedAt || candidate.archiveReason) return false;
  const fatalCategories = candidate.autoIngestReviewRecovery?.fatalCategories;
  if (Array.isArray(fatalCategories) && fatalCategories.length) return false;
  const correction = candidate.candidateNameCorrection || {};
  if (correction.budgetWait?.exhausted) return false;
  if (["corrected", "verified", "needs-review"].includes(correction.status)) return false;
  if (!needsCandidateNameVerification(candidate)) return false;
  const attempts = Number(correction.attempts || 0);
  const maxAttempts = positiveInteger(config.autoIngestNameCorrectionMaxAttempts, DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS);
  if (attempts >= maxAttempts) return false;
  const nextRetry = Date.parse(correction.nextRetryAt || "");
  return !Number.isFinite(nextRetry) || nextRetry <= currentTimeMs;
}

function isPendingNameVerificationCandidate(candidate = {}, config = {}, currentTimeMs = Date.now()) {
  if (candidate.autoIngestStatus || candidate.entryId || candidate.autoIngestEntryId) return false;
  if (candidate.status === "已归档" || candidate.archivedAt || candidate.archiveReason) return false;
  if (!needsCandidateNameVerification(candidate)) return false;
  const correction = candidate.candidateNameCorrection || {};
  if (correction.budgetWait?.exhausted) return false;
  if (["corrected", "verified", "needs-review"].includes(correction.status)) return false;
  const attempts = Number(correction.attempts || 0);
  const maxAttempts = positiveInteger(config.autoIngestNameCorrectionMaxAttempts, DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS);
  if (attempts >= maxAttempts) return false;
  const nextRetry = Date.parse(correction.nextRetryAt || "");
  return !Number.isFinite(nextRetry) || nextRetry <= currentTimeMs;
}

function needsCandidateNameVerification(candidate = {}) {
  if (/候选主体|公司名|公司名称|名称纠错|identity/i.test(String(candidate.autoIngestError || ""))) return true;
  if (!inspectCandidateSubjectConsistency(candidate).ok) return true;
  const companyName = normalizeCompanyName(candidate.companyName);
  const sourceTitle = normalizeCompanyName(candidate.sourceTitle);
  return Boolean(companyName && sourceTitle && !sourceTitle.includes(companyName));
}

function correctionRecord(candidate, result, attempts, status, timestamp) {
  return {
    ...(candidate.candidateNameCorrection?.budgetWait ? { budgetWait: candidate.candidateNameCorrection.budgetWait } : {}),
    version: 1,
    status,
    attempts,
    previousName: candidate.companyName || "",
    canonicalName: result.canonicalName || candidate.companyName || "",
    confidence: result.confidence,
    reason: result.reason || "",
    evidence: result.evidence || [],
    ...(result.modelCallWarnings?.length ? { modelCallWarnings: structuredClone(result.modelCallWarnings) } : {}),
    supersededDraftId: candidate.autoIngestDraftId || "",
    updatedAt: timestamp,
    nextRetryAt: ""
  };
}

function replaceCandidate(state, target, patch, updatedAt) {
  const key = candidateKey(target);
  return {
    ...state,
    financingRadar: {
      ...(state.financingRadar || {}),
      candidates: (state.financingRadar?.candidates || []).map((candidate) => (
        candidateKey(candidate) === key ? patch : candidate
      )),
      updatedAt
    }
  };
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

module.exports = {
  DEFAULT_NAME_CORRECTION_MAX_ATTEMPTS,
  DEFAULT_NAME_CORRECTION_RETRY_DELAY_MS,
  createFinancingCandidateNameCorrectionService,
  isNameCorrectionCandidate,
  isPendingNameVerificationCandidate,
  needsCandidateNameVerification
};
