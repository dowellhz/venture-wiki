"use strict";

const { inspectHistoricalAttemptGrant } = require("./financing-historical-attempt-grant.js");
const { Result } = require("../shared/result.js");
const { DEFAULT_AUTO_INGEST_MAX_ATTEMPTS } = require("./financing-radar-worker-config.js");
const { radarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");

function financingIngestAttemptLimit(config = {}, candidate = {}) {
  if (candidate.autoIngestHistoricalGrant !== undefined) {
    const inspected = inspectHistoricalAttemptGrant(candidate);
    return inspected.ok ? inspected.grant.maxAttempts : 0;
  }
  const configured = Number(config.autoIngestMaxAttempts);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULT_AUTO_INGEST_MAX_ATTEMPTS;
}

function inspectFinancingIngestAttemptBudget(candidate = {}, config = {}) {
  const attempts = Number(candidate.autoIngestAttempts ?? 0);
  const maxAttempts = financingIngestAttemptLimit(config, candidate);
  const historical = inspectHistoricalAttemptGrant(candidate);
  if (!historical.ok) return historical;
  if (historical.expired) return Result.fail("历史恢复额度已过期，保留产物和消耗记录", {
    code: "RADAR_HISTORICAL_GRANT_EXPIRED", attempts, maxAttempts
  });
  if (!Number.isSafeInteger(attempts) || attempts < 0) {
    return Result.fail("历史入库尝试计数不可靠，保留产物等待预算核对", { code: "RADAR_ATTEMPT_BUDGET_UNCERTAIN", maxAttempts });
  }
  if (attempts >= maxAttempts) {
    return Result.fail(`历史入库尝试已达 ${attempts}/${maxAttempts}，正文与来源继续保留；请核对或调整明确预算后重试`, {
      code: "RADAR_ATTEMPT_BUDGET_EXHAUSTED", attempts, maxAttempts
    });
  }
  return Result.ok({ attempts, maxAttempts });
}

function applyFinancingIngestReopenBudget(candidate, config = {}, updatedAt = "") {
  const budget = inspectFinancingIngestAttemptBudget(candidate, config);
  if (budget.ok) return candidate;
  return {
    ...candidate,
    autoIngestStatus: "failed", autoIngestDisposition: "budget-waiting",
    autoIngestFailureCategory: "attempt-budget", autoIngestError: budget.error,
    autoIngestNextRetryAt: "",
    autoIngestAttemptBudget: { code: budget.code, maxAttempts: budget.maxAttempts, updatedAt },
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.TERMINAL_FAILED,
      { blockingCode: budget.code, updatedAt })
  };
}

module.exports = { financingIngestAttemptLimit, inspectFinancingIngestAttemptBudget, applyFinancingIngestReopenBudget };
