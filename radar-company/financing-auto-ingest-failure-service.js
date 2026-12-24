const { buildFinancingDispatchRetry } = require("./financing-dispatch-retry-policy.js");
const { readRetainedDraftRepairBudget } = require("./financing-retained-draft-repair-budget.js");
const { isRecordedRetainedDraftRetry } = require("./financing-retained-draft-retry-policy.js");
const { financingIngestAttemptLimit, inspectFinancingIngestAttemptBudget, applyFinancingIngestReopenBudget } = require("./financing-ingest-attempt-budget.js");
const { RADAR_MODEL_BUDGET_WAIT_CODES } = require("./financing-model-budget-context-service.js");
"use strict";

const {
  classifyRadarAutoIngestFailure,
  cleanCell
} = require("./auto-ingest-utils.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  DEFAULT_AUTO_INGEST_MAX_ATTEMPTS,
  DEFAULT_AUTO_INGEST_RETRY_DELAY_MS
} = require("./financing-radar-worker-config.js");

function createRadarAutoIngestFailureService(deps = {}) {
  const markCandidateAutoIngest = deps.markCandidateAutoIngest;
  const audit = deps.audit;
  const log = deps.log || (() => {});

  async function scheduleCandidateDispatchRetry(candidate, reason, config) {
    const decision = buildFinancingDispatchRetry(candidate, reason, config, (deps.now || Date.now)());
    if (!decision.ok) return decision;
    await markCandidateAutoIngest(candidate, decision.patch);
    return decision;
  }

  async function scheduleCandidateAutoIngestRetry(candidate, reason, config, options = {}) {
    const repairStage = options.repairStage;
    const repairBudget = repairStage ? readRetainedDraftRepairBudget(candidate.autoIngestReviewRecovery,
      repairStage, config.retainedDraftRepairMaxAttempts) : null;
    const currentAttempts = repairBudget ? repairBudget.attempts : Math.max(0, Number(candidate.autoIngestAttempts || 0));
    const attempts = currentAttempts + (repairStage && options.attemptRecorded ? 0 : 1);
    const maxAttempts = repairBudget ? repairBudget.maxAttempts : financingIngestAttemptLimit(config, candidate);
    const nowMs = Date.now();
    if (attempts >= maxAttempts) {
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "failed",
        autoIngestDisposition: "final",
        autoIngestFailureCategory: options.category || "retry-exhausted",
        autoIngestAt: new Date(nowMs).toISOString(),
        autoIngestError: `${reason}；已尝试${repairStage ? "草稿阶段修复" : "入库"} ${attempts}/${maxAttempts} 次，停止自动${repairStage ? "修复，保留草稿等待重试" : "再次入库"}。`,
        ...(repairStage ? {} : { autoIngestAttempts: attempts }),
        autoIngestJobId: "",
        autoIngestNextRetryAt: "",
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED, {
          updatedAt: new Date(nowMs).toISOString(),
          blockingCode: options.category || "retry_exhausted"
        })
      });
      return { status: "failed", attempts, maxAttempts };
    }
    const retryDelayMs = Math.max(1000, config.autoIngestRetryDelayMs || DEFAULT_AUTO_INGEST_RETRY_DELAY_MS);
    const nextRetryAt = new Date(nowMs + retryDelayMs).toISOString();
    const retryEvent = options.recoveryFromTerminal === true
      ? RADAR_WORKFLOW_EVENTS.RECOVERY_RETRY_SCHEDULED
      : RADAR_WORKFLOW_EVENTS.RETRY_SCHEDULED;
    const retryAction = options.recoveryFromTerminal === true ? "修复保留草稿" : "再次入库";
    await markCandidateAutoIngest(candidate, {
      autoIngestStatus: "retrying",
      autoIngestDisposition: "retryable",
      autoIngestFailureCategory: options.category || "",
      autoIngestAt: new Date(nowMs).toISOString(),
      autoIngestError: `${reason}；将在 ${formatRetryDelay(retryDelayMs)}后自动${retryAction}（${attempts}/${maxAttempts}）。`,
      ...(repairStage ? {} : { autoIngestAttempts: attempts }),
      autoIngestJobId: "",
      autoIngestNextRetryAt: nextRetryAt,
      ...workflowPatch(candidate, retryEvent, {
        updatedAt: new Date(nowMs).toISOString(),
        nextActionAt: nextRetryAt,
        blockingCode: options.category || "retry_scheduled"
      })
    });
    return { status: "retrying", attempts, maxAttempts, nextRetryAt };
  }

  async function handleCandidateAutoIngestFailure(candidate, reason, config, options = {}) {
    if (RADAR_MODEL_BUDGET_WAIT_CODES.includes(options.code)) {
      const updatedAt = new Date().toISOString();
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "failed", autoIngestDisposition: "budget-waiting",
        autoIngestFailureCategory: "model-budget", autoIngestError: reason,
        autoIngestAt: updatedAt, autoIngestNextRetryAt: "",
        autoIngestBudgetWait: { code: options.code, jobId: candidate.autoIngestJobId || "", updatedAt },
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED, { updatedAt, blockingCode: options.code })
      });
      return { status: "blocked", category: "model-budget", retryable: false, recovery: "budget-migration" };
    }
    const classification = options.classification || classifyRadarAutoIngestFailure(reason);
    if (options.deferToEntityEvidence && candidate.autoIngestDraftId) {
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "failed",
        autoIngestDisposition: "entity-evidence-pending",
        autoIngestFailureCategory: classification.category,
        autoIngestError: reason,
        autoIngestJobId: "",
        autoIngestNextRetryAt: "",
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ENTITY_EVIDENCE_REQUIRED)
      });
      return { status: "blocked", category: classification.category, retryable: false, recovery: "entity-evidence" };
    }
    if (options.manualReviewRequired || classification.manualReview) {
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "failed",
        autoIngestDisposition: "manual-review",
        autoIngestFailureCategory: classification.category,
        autoIngestAt: new Date().toISOString(),
        autoIngestError: reason,
        autoIngestJobId: "",
        autoIngestNextRetryAt: "",
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.MANUAL_REVIEW_REQUIRED, {
          blockingCode: classification.category
        })
      });
      return {
        status: "blocked",
        category: classification.category,
        retryable: false,
        recovery: "manual-review"
      };
    }
    if (options.deferToRetainedDraftRecovery) {
      const attempts = Math.max(0, Number(candidate.autoIngestAttempts || 0)) + 1;
      const maxAttempts = financingIngestAttemptLimit(config, candidate);
      await markCandidateAutoIngest(candidate, {
        autoIngestStatus: "failed",
        autoIngestDisposition: "recoverable-draft",
        autoIngestFailureCategory: classification.category,
        autoIngestAt: new Date().toISOString(),
        autoIngestError: `${reason}；已保留草稿，等待自动修复或重新生成。`,
        autoIngestAttempts: attempts,
        autoIngestNextRetryAt: "",
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.DRAFT_RETAINED, {
          blockingCode: classification.category
        })
      });
      return {
        status: "failed",
        attempts,
        maxAttempts,
        category: classification.category,
        retryable: true,
        recovery: "retained-draft"
      };
    }
    if (classification.retryable) {
      const retry = await scheduleCandidateAutoIngestRetry(candidate, reason, config, {
        category: classification.category
      });
      return { ...retry, category: classification.category, retryable: true };
    }
    const attempts = Math.max(0, Number(candidate.autoIngestAttempts || 0)) + 1;
    const maxAttempts = financingIngestAttemptLimit(config, candidate);
    await markCandidateAutoIngest(candidate, {
      autoIngestStatus: "failed",
      autoIngestDisposition: "final",
      autoIngestFailureCategory: classification.category,
      autoIngestAt: new Date().toISOString(),
      autoIngestError: `${reason}；判定为${classification.category === "quality" ? "资料质量/校验问题" : "不可重试问题"}，停止自动再次入库。`,
      autoIngestAttempts: attempts,
      autoIngestJobId: "",
      autoIngestNextRetryAt: "",
      ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED, {
        blockingCode: classification.category
      })
    });
    return { status: "failed", attempts, maxAttempts, category: classification.category, retryable: false };
  }

  async function finalizeNonRetryableAutoIngestFailures(state, config = {}) {
    const candidates = Array.isArray(state?.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    let changed = 0;
    const nextCandidates = candidates.slice();
    for (const [index, candidate] of candidates.entries()) {
      if (candidate.autoIngestStatus !== "retrying"
        && (candidate.autoIngestStatus || candidate.autoIngestHistoricalGrant === undefined)) continue;
      const grantBudget = candidate.autoIngestHistoricalGrant !== undefined
        ? inspectFinancingIngestAttemptBudget(candidate, config) : null;
      if (grantBudget && !grantBudget.ok && grantBudget.code !== "RADAR_ATTEMPT_BUDGET_EXHAUSTED") {
        const guarded = applyFinancingIngestReopenBudget(candidate, config, new Date().toISOString());
        const saved = await markCandidateAutoIngest(candidate, guarded);
        nextCandidates[index] = saved || guarded;
        changed += 1;
        continue;
      }
      if (candidate.autoIngestStatus !== "retrying") continue;
      if (isRecordedRetainedDraftRetry(candidate)) continue;
      const maxAttempts = financingIngestAttemptLimit(config, candidate);
      const attempts = Math.max(0, Number(candidate.autoIngestAttempts || 0));
      const nextRetryAt = Date.parse(candidate.autoIngestNextRetryAt || "");
      if (attempts < maxAttempts && Number.isFinite(nextRetryAt)) continue;
      const reason = cleanCell(candidate.autoIngestError || "");
      const classification = classifyRadarAutoIngestFailure(reason);
      if (attempts < maxAttempts && classification.retryable) continue;
      const patch = {
        autoIngestStatus: "failed",
        autoIngestDisposition: "final",
        autoIngestFailureCategory: classification.category,
        autoIngestAt: new Date().toISOString(),
        autoIngestError: `${reason || "不可重试问题"}；判定为${classification.category === "quality" ? "资料质量/校验问题" : "不可重试问题"}，停止自动再次入库。`,
        autoIngestAttempts: Math.max(1, attempts),
        autoIngestJobId: "",
        autoIngestNextRetryAt: "",
        ...workflowPatch(candidate, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED, {
          blockingCode: classification.category
        })
      };
      const saved = await markCandidateAutoIngest(candidate, patch);
      nextCandidates[index] = saved && typeof saved === "object" ? saved : { ...candidate, ...patch };
      changed += 1;
    }
    if (!changed) return state;
    const nextState = { ...state, financingRadar: { ...(state.financingRadar || {}), candidates: nextCandidates, updatedAt: new Date().toISOString() } };
    await audit.record("financing.radar.auto_ingest.final_failure", {
      actor: "融资雷达后台",
      changed,
      maxAttempts: financingIngestAttemptLimit(config),
      reason: "non-retryable historical failure"
    });
    log(`finalized non-retryable radar auto-ingest failures: ${changed}`);
    return nextState;
  }

  return {
    finalizeNonRetryableAutoIngestFailures,
    handleCandidateAutoIngestFailure,
    scheduleCandidateAutoIngestRetry,
    scheduleCandidateDispatchRetry
  };
}

function workflowPatch(candidate, event, context = {}) {
  return radarCandidateWorkflowPatch(candidate, event, context);
}

function formatRetryDelay(value) {
  const minutes = Math.max(1, Math.ceil(Number(value || 0) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours} 小时 ${remainingMinutes} 分钟` : `${hours} 小时`;
}

module.exports = {
  DEFAULT_AUTO_INGEST_MAX_ATTEMPTS,
  DEFAULT_AUTO_INGEST_RETRY_DELAY_MS,
  createRadarAutoIngestFailureService
};
