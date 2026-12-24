"use strict";

const { legacyOutage, waitForSemanticService } = require("./semantic-service-recovery.js");
const { createHash } = require("node:crypto");
const { buildCandidateBudgetWait, isCandidateModelBudgetFailure } = require("./financing-candidate-budget-wait-policy.js");

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const SEMANTIC_BACKLOG_POLICY_VERSION = "3";
const DEFAULT_MAX_PER_RUN = 2;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 15 * 60 * 1000;

function createFinancingCandidateSemanticBacklogService({
  normalizeCandidate,
  workCoordinator,
  prepareBudget = null,
  writeRadarState,
  appendAuditEvent,
  now = () => new Date()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function processPendingCandidates(state = {}, config = {}) {
    if (typeof normalizeCandidate !== "function") return state;
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    const nextCandidates = [...candidates];
    const limit = positiveInt(config.aiSemanticNormalizationBacklogMaxPerRun, DEFAULT_MAX_PER_RUN);
    let attempted = 0;
    let changed = false;
    let aggregateWriteRequired = false;

    for (let index = 0; index < nextCandidates.length && attempted < limit; index += 1) {
      const candidate = nextCandidates[index];
      if (!isSemanticWorkDue(candidate, config, now())) continue;
      const claimed = await workCoordinator.claimCandidate(candidate, "normalize_semantics", {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!claimed.ok || !claimed.claimed) {
        if (!claimed.ok) await recordWorkFailure("claim", candidate, claimed.error);
        continue;
      }
      attempted += 1;
      // Recheck the leased row: a second worker may have finished since the snapshot.
      if (claimed.claim.candidate && !isSemanticWorkDue(claimed.claim.candidate, config, now())) {
        const skipped = await workCoordinator.releaseCandidate(claimed.claim, { status: "completed", outcome: "not_due" });
        if (!skipped.ok) await recordWorkFailure("release", candidate, skipped.error);
        continue;
      }
      const checkpointed = await workCoordinator.checkpointCandidate(claimed.claim, {
        step: "semantic_normalization",
        inputFingerprint: semanticInputFingerprint(candidate),
        policyVersion: SEMANTIC_BACKLOG_POLICY_VERSION,
        updatedAt: now().toISOString()
      }, { leaseDurationMs: config.autoIngestCandidateWorkLeaseMs });
      if (!checkpointed.ok) {
        await recordWorkFailure("checkpoint", candidate, checkpointed.error);
        continue;
      }
      const prepared = prepareBudget ? await prepareBudget(checkpointed.claim) : { ok: true, claim: checkpointed.claim, context: {} };
      const activeClaim = prepared.claim || checkpointed.claim;
      const claimedCandidate = activeClaim?.candidate || candidate;
      const normalized = prepared.ok ? await normalizeCandidate(claimedCandidate, config, prepared.context) : null;
      const failure = !prepared.ok ? prepared : normalized?.semanticNormalization?.modelFailure;
      const budgetWaiting = !prepared.ok || isCandidateModelBudgetFailure(failure);
      const completed = budgetWaiting ? completeBudgetWait(claimedCandidate, failure, now())
        : completeSemanticAttempt(claimedCandidate, normalized, config, now());
      const released = await workCoordinator.releaseCandidate(activeClaim, {
        status: "completed",
        outcome: completed.outcome,
        candidatePatch: completed.candidate,
        checkpoint: {
          step: budgetWaiting ? "model_budget_waiting" : "semantic_normalization_completed",
          outcome: completed.outcome,
          inputFingerprint: completed.inputFingerprint,
          policyVersion: SEMANTIC_BACKLOG_POLICY_VERSION,
          completedAt: now().toISOString()
        }
      });
      if (!released.ok) {
        await recordWorkFailure("release", candidate, released.error);
        continue;
      }
      changed = true;
      aggregateWriteRequired ||= !claimed.durable;
      nextCandidates[index] = released.claim?.candidate || completed.candidate;
      await audit.record("financing.radar.semantic_backlog.completed", {
        actor: "融资雷达后台",
        companyName: candidate.companyName || "",
        outcome: completed.outcome,
        attempts: completed.candidate.semanticNormalization?.attempts || 0,
        nextRetryAt: completed.candidate.semanticNormalization?.nextRetryAt || "",
        serviceCode: completed.candidate.semanticNormalization?.serviceWait?.code || ""
      });
      if (normalized?.semanticNormalization?.serviceCode) break;
    }

    if (!changed) return state;
    const financingRadar = {
      ...(state.financingRadar || {}),
      candidates: nextCandidates,
      updatedAt: now().toISOString()
    };
    if (aggregateWriteRequired) await writeRadarState(financingRadar);
    return { ...state, financingRadar };
  }

  async function recordWorkFailure(step, candidate, error) {
    await audit.record("financing.radar.semantic_backlog.work_failure", {
      actor: "融资雷达后台",
      companyName: candidate.companyName || "",
      step,
      reason: error?.message || String(error || "")
    });
  }

  return { processPendingCandidates };
}

function completeSemanticAttempt(candidate, normalized, config, at) {
  const timestamp = at.toISOString();
  const previous = candidate.semanticNormalization || {};
  const result = normalized?.semanticNormalization || {};
  const attempts = Math.max(0, Number(previous.attempts || 0)) + 1;
  const maxAttempts = positiveInt(config.aiSemanticNormalizationMaxAttempts, DEFAULT_MAX_ATTEMPTS);
  const inputFingerprint = semanticInputFingerprint(candidate);
  if (result.serviceCode) {
    return waitForSemanticService(candidate, result.serviceCode, timestamp, inputFingerprint, SEMANTIC_BACKLOG_POLICY_VERSION);
  }
  const semanticNormalization = {
    ...result,
    ...(previous.budgetWait && !legacyOutage(previous) ? { budgetWait: previous.budgetWait } : {}),
    attempts,
    lastAttemptAt: timestamp,
    inputFingerprint,
    policyVersion: SEMANTIC_BACKLOG_POLICY_VERSION,
    nextRetryAt: "",
    blockingCode: ""
  };

  if (result.status === "confirmed") {
    return {
      candidate: {
        ...normalized,
        semanticNormalization,
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.SEMANTIC_READY, { updatedAt: timestamp })
      },
      inputFingerprint,
      outcome: "semantic_ready"
    };
  }
  if (result.status === "rejected") {
    return {
      candidate: {
        ...normalized,
        status: "已归档",
        archivedAt: timestamp,
        autoIngestStatus: "suppressed",
        autoIngestDisposition: "semantic-rejected",
        autoIngestError: result.warnings?.join("；") || "AI 未确认该主体的融资事件",
        semanticNormalization,
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, { updatedAt: timestamp })
      },
      inputFingerprint,
      outcome: "semantic_rejected"
    };
  }
  if (attempts >= maxAttempts) {
    semanticNormalization.blockingCode = "semantic_normalization_exhausted";
    return {
      candidate: {
        ...normalized,
        semanticNormalization,
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.SEMANTIC_EXHAUSTED, {
          updatedAt: timestamp,
          blockingCode: semanticNormalization.blockingCode
        })
      },
      inputFingerprint,
      outcome: "semantic_exhausted"
    };
  }
  const nextRetryAt = new Date(at.getTime() + retryDelay(config, attempts)).toISOString();
  semanticNormalization.nextRetryAt = nextRetryAt;
  semanticNormalization.blockingCode = "semantic_normalization_retry_scheduled";
  return {
    candidate: {
      ...normalized,
      semanticNormalization,
      ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.SEMANTIC_RETRY_SCHEDULED, {
        updatedAt: timestamp,
        nextActionAt: nextRetryAt,
        blockingCode: semanticNormalization.blockingCode
      })
    },
    inputFingerprint,
    outcome: "semantic_retry_scheduled"
  };
}

function completeBudgetWait(candidate, failure, at) {
  const timestamp = at.toISOString();
  const semantic = candidate.semanticNormalization || {};
  const { budgetWait, nextRetryAt } = buildCandidateBudgetWait(semantic.budgetWait, failure, at, DEFAULT_RETRY_DELAY_MS);
  return { outcome: "model_budget_waiting", inputFingerprint: semanticInputFingerprint(candidate), candidate: {
    ...candidate,
    semanticNormalization: { ...semantic, nextRetryAt, budgetWait,
      ...(budgetWait.exhausted ? { recoveryStopped: true } : {}) },
    ...radarCandidateWorkflowPatch(candidate, budgetWait.exhausted ? RADAR_WORKFLOW_EVENTS.SEMANTIC_EXHAUSTED
      : RADAR_WORKFLOW_EVENTS.SEMANTIC_RETRY_SCHEDULED,
    { updatedAt: timestamp, nextActionAt: nextRetryAt, blockingCode: failure.code || "RADAR_MODEL_BUDGET_UNAVAILABLE" })
  } };
}

function isSemanticWorkDue(candidate = {}, config = {}, at = new Date()) {
  const semantic = candidate.semanticNormalization || {};
  if (!["pending", "warning"].includes(semantic.status)) return false;
  if (["published", "archived", "failed"].includes(candidate.workflow?.outcome)) return false;
  if (semantic.serviceWait?.exhausted || (semantic.budgetWait?.exhausted && !legacyOutage(semantic))) return false;
  if (candidate.archivedAt || candidate.autoIngestEntryId || ["running", "queued", "succeeded", "suppressed"].includes(candidate.autoIngestStatus)) return false;
  if (semantic.serviceWait || legacyOutage(semantic)) {
    if (candidate.autoIngestDraftId || candidate.workflow?.stage && candidate.workflow.stage !== "semantic_pending") return false;
    return !(Date.parse(semantic.nextRetryAt) > at.getTime());
  }
  if (semantic.budgetWait && Date.parse(semantic.nextRetryAt || "") > at.getTime()) return false;
  const fingerprintChanged = semantic.inputFingerprint
    && semantic.inputFingerprint !== semanticInputFingerprint(candidate);
  const policyChanged = semantic.policyVersion
    && semantic.policyVersion !== SEMANTIC_BACKLOG_POLICY_VERSION;
  const attempts = Math.max(0, Number(semantic.attempts || 0));
  const maxAttempts = positiveInt(config.aiSemanticNormalizationMaxAttempts, DEFAULT_MAX_ATTEMPTS);
  if (attempts >= maxAttempts && !fingerprintChanged && !policyChanged) return false;
  const nextRetryMs = Date.parse(semantic.nextRetryAt || "");
  return !Number.isFinite(nextRetryMs) || nextRetryMs <= at.getTime() || fingerprintChanged || policyChanged;
}

function semanticInputFingerprint(candidate = {}) {
  const input = [
    candidate.companyName,
    candidate.sourceTitle,
    candidate.sourceText,
    candidate.summary,
    candidate.round,
    candidate.amount,
    candidate.sourceUrl
  ].map((value) => String(value || "").trim()).join("\n");
  return createHash("sha256").update(input).digest("hex");
}

function retryDelay(config, attempts) {
  const base = positiveInt(config.aiSemanticNormalizationRetryDelayMs, DEFAULT_RETRY_DELAY_MS);
  return Math.min(6 * 60 * 60 * 1000, base * (2 ** Math.max(0, attempts - 1)));
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

module.exports = {
  SEMANTIC_BACKLOG_POLICY_VERSION,
  completeSemanticAttempt,
  createFinancingCandidateSemanticBacklogService,
  isSemanticWorkDue,
  semanticInputFingerprint
};
