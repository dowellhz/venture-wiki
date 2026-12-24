"use strict";
const { Result } = require("../shared/result.js");
const { radarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");

// Only use before sending the ingest request. A lost response is not proof of non-execution.
function buildFinancingDispatchRetry(candidate, reason, config = {}, nowMs = Date.now()) {
  if (candidate.autoIngestJobId
    || ["published", "archived", "failed"].includes(candidate.workflow?.outcome)) {
    return Result.fail("候选已绑定任务或进入终态，不能按未派发失败重试", { code: "RADAR_DISPATCH_RETRY_CONFLICT" });
  }
  const previous = candidate.autoIngestDispatchRetry;
  const maxAttempts = previous?.maxAttempts ?? config.schedulingRecoveryMaxAttempts ?? 3;
  const maxAgeMs = previous?.maxAgeMs ?? config.schedulingRecoveryMaxAgeMs ?? 7 * 86400000;
  const startedAt = previous?.startedAt ?? nowMs;
  const attempts = previous?.attempts ?? 0;
  const delayMs = Math.max(1000, config.autoIngestRetryDelayMs ?? 300000);
  if (![maxAttempts, maxAgeMs, delayMs].every(value => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(attempts) || attempts < 0 || attempts >= Number.MAX_SAFE_INTEGER
    || !Number.isSafeInteger(startedAt) || startedAt < 0 || !Number.isSafeInteger(nowMs)
    || nowMs < startedAt || nowMs + delayMs > 8640000000000000
    || (previous && (previous.version !== 1 || ["attempts", "maxAttempts", "maxAgeMs", "startedAt"]
      .some(key => !Number.isSafeInteger(previous[key]))))) {
    return Result.fail("未派发重试预算无效，保留原记录等待核对", { code: "RADAR_DISPATCH_RETRY_INVALID" });
  }
  const count = attempts + 1;
  const exhausted = count >= maxAttempts || nowMs - startedAt >= maxAgeMs;
  const updatedAt = new Date(nowMs).toISOString();
  const nextActionAt = exhausted ? "" : new Date(nowMs + delayMs).toISOString();
  return Result.ok({ attempts: count, maxAttempts, exhausted, patch: {
    autoIngestDispatchRetry: { version: 1, attempts: count, maxAttempts, maxAgeMs, startedAt, updatedAt, exhausted },
    autoIngestStatus: exhausted ? "failed" : "retrying",
    autoIngestDisposition: exhausted ? "scheduling-wait" : "retryable",
    autoIngestFailureCategory: "dispatch-unavailable", autoIngestAt: updatedAt,
    autoIngestError: `${reason}；未派发重试 ${count}/${maxAttempts}${exhausted ? "，停止自动派发，保留产物等待重试" : "，等待下次派发"}`,
    autoIngestNextRetryAt: nextActionAt,
    ...radarCandidateWorkflowPatch(candidate, exhausted ? RADAR_WORKFLOW_EVENTS.SCHEDULING_DEFERRED
      : RADAR_WORKFLOW_EVENTS.RETRY_SCHEDULED, { updatedAt, nextActionAt,
      blockingCode: exhausted ? "dispatch_budget_exhausted" : "dispatch_unavailable" })
  } });
}
module.exports = { buildFinancingDispatchRetry };
