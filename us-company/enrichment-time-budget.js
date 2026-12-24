"use strict";

const STANDARD_STAGE_BUDGETS_MS = Object.freeze({
  primarySearch: 60000,
  primaryNormalization: 90000,
  canonicalSupplement: 30000,
  finalize: 15000
});

const CORRECTION_STAGE_BUDGETS_MS = Object.freeze({
  primarySearch: 75000,
  primaryNormalization: 100000,
  canonicalSupplement: 90000,
  correctionPlanning: 90000,
  correctionSearch: 100000,
  correctedNormalization: 100000,
  finalCorrectionDecision: 90000,
  finalize: 25000
});

function resolveEnrichmentTimeBudget(candidate = {}, config = {}, nowMs = Date.now()) {
  const configuredMs = Math.max(30, Number(config.enrichmentTimeoutSeconds || 180)) * 1000;
  const correctionEnabled = needsCorrectionBudget(candidate);
  const stages = correctionEnabled
    ? CORRECTION_STAGE_BUDGETS_MS
    : STANDARD_STAGE_BUDGETS_MS;
  const derivedMs = Object.values(stages).reduce((total, value) => total + value, 0);
  const totalTimeoutMs = Math.max(configuredMs, derivedMs);
  return {
    correctionEnabled,
    stages: { ...stages },
    totalTimeoutMs,
    deadlineAt: new Date(nowMs + totalTimeoutMs).toISOString()
  };
}

function createEnrichmentStageContext(context = {}, budget = {}, stage = "") {
  const stageTimeoutMs = Number(budget.stages?.[stage] || 0);
  return {
    ...context,
    enrichmentStage: stage,
    enrichmentStageTimeoutMs: stageTimeoutMs,
    enrichmentDeadlineAt: budget.deadlineAt || "",
    modelTimeoutMs: stageTimeoutMs || context.modelTimeoutMs,
    modelMaxAttempts: 1,
    pageFetchTimeoutMs: stageTimeoutMs || context.pageFetchTimeoutMs
  };
}

async function runEnrichmentWithTimeout(enrichmentService, candidate, config = {}, {
  context = {},
  nowMs = Date.now(),
  scheduleTimeout = setTimeout,
  cancelTimeout = clearTimeout
} = {}) {
  const budget = resolveEnrichmentTimeBudget(candidate, config, nowMs);
  const controller = new AbortController();
  const signal = combineSignals(context.signal, controller.signal);
  let latestCheckpoint = null;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = scheduleTimeout(() => {
      const error = new Error(`US radar candidate enrichment timed out after ${budget.totalTimeoutMs}ms`);
      error.name = "AbortError";
      error.enrichmentCheckpoint = latestCheckpoint;
      error.enrichmentBudget = budget;
      controller.abort(error);
      reject(error);
    }, budget.totalTimeoutMs);
  });
  try {
    return await Promise.race([
      enrichmentService.enrichCandidate(candidate, {
        ...context,
        config,
        signal,
        enrichmentBudget: budget,
        onEnrichmentCheckpoint: async (checkpoint) => {
          latestCheckpoint = checkpoint;
          await context.onEnrichmentCheckpoint?.(checkpoint);
        }
      }),
      timeout
    ]);
  } catch (error) {
    if (!error.enrichmentCheckpoint) error.enrichmentCheckpoint = latestCheckpoint;
    if (!error.enrichmentBudget) error.enrichmentBudget = budget;
    throw error;
  } finally {
    cancelTimeout(timer);
  }
}

function needsCorrectionBudget(candidate = {}) {
  return candidate.status === "evidence_pending"
    || Number(candidate.sourceGateRetryCount || 0) > 0
    || Number(candidate.enrichmentAttempts || 0) > 1
    || Boolean(candidate.sourceCorrection)
    || (Array.isArray(candidate.sourceCorrectionHistory) && candidate.sourceCorrectionHistory.length > 0);
}

function combineSignals(parentSignal, timeoutSignal) {
  if (parentSignal && typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return AbortSignal.any([parentSignal, timeoutSignal]);
  }
  return parentSignal || timeoutSignal;
}

module.exports = {
  CORRECTION_STAGE_BUDGETS_MS,
  STANDARD_STAGE_BUDGETS_MS,
  createEnrichmentStageContext,
  needsCorrectionBudget,
  resolveEnrichmentTimeBudget,
  runEnrichmentWithTimeout
};
