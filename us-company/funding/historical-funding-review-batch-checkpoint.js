"use strict";

const { buildPipelineInputRevision } = require("../../shared/pipeline-stage-checkpoint-service.js");

const DESIGN_VERSION = "historical-funding-review-batch-v1";
const PROMPT_VERSION = "historical-funding-review-v1";
const DEFAULT_BUDGET = Object.freeze({
  maxBatchMs: 10 * 60 * 1000,
  maxCompanyMs: 2 * 60 * 1000,
  maxCompanyAttempts: 2
});

function buildBatchIdentity(companies = [], options = {}, modelRevision = "") {
  const inputRevision = buildPipelineInputRevision({
    companies: companies.map((company) => ({
      id: company.id,
      updatedAt: company.updatedAt || ""
    })),
    execute: options.execute === true,
    expectedCommit: options.execute ? options.expectedCommit || "" : "",
    modelRevision,
    designVersion: DESIGN_VERSION,
    promptVersion: PROMPT_VERSION
  });
  return {
    jobId: `job_us_funding_history_${inputRevision.slice(0, 24)}`,
    inputRevision,
    mode: options.execute ? "execute" : "dry-run",
    modelRevision: String(modelRevision || "unconfigured"),
    designVersion: DESIGN_VERSION,
    promptVersion: PROMPT_VERSION,
    targets: companies
  };
}

function createCheckpoint(identity, budget, targets, nowMs) {
  const createdAt = isoNow(nowMs);
  return {
    version: 1,
    taskId: identity.jobId,
    inputRevision: identity.inputRevision,
    modelRevision: identity.modelRevision,
    designVersion: identity.designVersion,
    promptVersion: identity.promptVersion,
    status: "queued",
    completedCompanyIds: [],
    failedCompanyIds: [],
    attemptsByCompanyId: {},
    resultsByCompanyId: {},
    companyCheckpointsById: {},
    nextCompanyId: targets[0]?.id || "",
    retryCount: 0,
    budget,
    failureReason: "",
    createdAt,
    updatedAt: createdAt
  };
}

function restoreCheckpoint(value, identity, budget, targets, nowMs) {
  const compatible = value?.version === 1
    && value.inputRevision === identity.inputRevision
    && value.designVersion === identity.designVersion
    && value.promptVersion === identity.promptVersion
    && value.modelRevision === identity.modelRevision;
  return compatible
    ? {
        ...value,
        attemptsByCompanyId: { ...(value.attemptsByCompanyId || {}) },
        resultsByCompanyId: { ...(value.resultsByCompanyId || {}) },
        companyCheckpointsById: { ...(value.companyCheckpointsById || {}) },
        budget,
        restored: true
      }
    : createCheckpoint(identity, budget, targets, nowMs);
}

function buildSummary(checkpoint = {}, targets = [], identity = {}) {
  const results = targets.map((company) => checkpoint.resultsByCompanyId?.[company.id]).filter(Boolean);
  const completed = new Set(checkpoint.completedCompanyIds || []);
  const retryable = targets.filter((company) => (
    !completed.has(company.id)
    && Number(checkpoint.attemptsByCompanyId?.[company.id] || 0) < Number(checkpoint.budget?.maxCompanyAttempts || 1)
  )).length;
  return {
    jobId: identity.jobId || checkpoint.taskId || "",
    mode: identity.mode || "",
    total: targets.length,
    completed: completed.size,
    written: results.filter((result) => result.written).length,
    failed: results.filter((result) => !result.ok).length,
    retryable,
    decisions: summarizeDecisions(results),
    results
  };
}

function summarizeDecisions(results = []) {
  return results.reduce((totals, result) => {
    for (const [key, value] of Object.entries(result.decisions || {})) {
      totals[key] = (totals[key] || 0) + Number(value || 0);
    }
    return totals;
  }, { accept: 0, repair: 0, reject: 0, unresolved: 0 });
}

function normalizeBudget(options = {}) {
  return {
    maxBatchMs: positiveNumber(options.maxBatchMs, DEFAULT_BUDGET.maxBatchMs),
    maxCompanyMs: positiveNumber(options.maxCompanyMs, DEFAULT_BUDGET.maxCompanyMs),
    maxCompanyAttempts: Math.max(1, Math.floor(positiveNumber(
      options.maxCompanyAttempts,
      DEFAULT_BUDGET.maxCompanyAttempts
    )))
  };
}

function hasRetryableTargets(checkpoint = {}, budget = DEFAULT_BUDGET) {
  const completed = new Set(checkpoint?.completedCompanyIds || []);
  const ids = Object.keys(checkpoint?.attemptsByCompanyId || {});
  if (checkpoint?.nextCompanyId && !completed.has(checkpoint.nextCompanyId)) return true;
  return ids.some((id) => !completed.has(id)
    && Number(checkpoint.attemptsByCompanyId[id] || 0) < Number(budget.maxCompanyAttempts || 1));
}

function progressPayload(checkpoint, targets = [], company = null) {
  return {
    stage: checkpoint.status || "running",
    status: checkpoint.status || "running",
    message: company ? `已复核 ${company.title || company.id}` : "历史融资复核已排队",
    completed: (checkpoint.completedCompanyIds || []).length,
    total: targets.length,
    nextCompanyId: checkpoint.nextCompanyId || "",
    updatedAt: checkpoint.updatedAt
  };
}

function nextPendingCompanyId(targets, completedIds) {
  const completed = new Set(completedIds || []);
  return targets.find((company) => !completed.has(company.id))?.id || "";
}

function mergeCompanyCheckpoint(current = {}, patch = {}, nowMs) {
  return {
    ...current,
    ...patch,
    evidence: patch.evidence || current.evidence || [],
    modelReview: patch.modelReview || current.modelReview || null,
    updatedAt: isoNow(nowMs)
  };
}

function remainingMs(startedMs, maxBatchMs, nowMs) {
  return Math.max(1, maxBatchMs - (nowMs() - startedMs));
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isoNow(nowMs) {
  return new Date(nowMs()).toISOString();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

module.exports = {
  DEFAULT_BUDGET,
  DESIGN_VERSION,
  PROMPT_VERSION,
  buildBatchIdentity,
  buildSummary,
  createCheckpoint,
  hasRetryableTargets,
  isoNow,
  mergeCompanyCheckpoint,
  nextPendingCompanyId,
  normalizeBudget,
  progressPayload,
  remainingMs,
  restoreCheckpoint,
  unique
};
