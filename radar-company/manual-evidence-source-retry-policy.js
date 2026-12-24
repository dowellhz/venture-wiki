"use strict";
const { Result } = require("../shared/result.js");
const { calculateRetryDelay } = require("../shared/retry.js");
const MAX_ATTEMPTS = 3;
const MAX_MANUAL_GRANTS = 2;
function reserveSourceRecoveryAttempt(previous, nowMs, leaseExpiresAt = 0) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) return Result.fail("恢复时钟无效", { code: "RADAR_SOURCE_RETRY_INVALID" });
  const state = previous || { version: 1, attempts: 0, nextAttemptAt: 0, status: "waiting" };
  const manualGrants = state.manualGrants ?? 0;
  const attemptLimit = MAX_ATTEMPTS + manualGrants;
  if (state.version !== 1 || !Number.isSafeInteger(manualGrants) || manualGrants < 0 || manualGrants > MAX_MANUAL_GRANTS
    || !Number.isSafeInteger(state.attempts) || state.attempts < 0 || state.attempts > attemptLimit
    || !Number.isSafeInteger(state.nextAttemptAt) || state.nextAttemptAt < 0
    || !["waiting", "running", "completed", "blocked"].includes(state.status)) {
    return Result.fail("来源恢复用量记录无效", { code: "RADAR_SOURCE_RETRY_INVALID" });
  }
  if (state.status === "completed") return Result.ok({ claimed: false, completed: true });
  if (leaseExpiresAt > nowMs || state.nextAttemptAt > nowMs) return Result.ok({ claimed: false, nextAttemptAt: Math.max(leaseExpiresAt, state.nextAttemptAt) });
  if (state.attempts >= attemptLimit || state.status === "blocked") return Result.ok({ claimed: false, blocked: true });
  return Result.ok({ claimed: true, state: { ...state, attempts: state.attempts + 1, status: "running", updatedAt: nowMs } });
}
function finishSourceRecoveryAttempt(state, nowMs, outcome = {}) {
  const manualGrants = state?.manualGrants ?? 0;
  const attemptLimit = MAX_ATTEMPTS + manualGrants;
  if (!state || state.version !== 1 || !Number.isSafeInteger(state.nextAttemptAt) || state.nextAttemptAt < 0
    || !Number.isSafeInteger(manualGrants) || manualGrants < 0 || manualGrants > MAX_MANUAL_GRANTS
    || !Number.isSafeInteger(state.attempts) || state.attempts < 1 || state.attempts > attemptLimit
    || state.status !== "running" || !Number.isSafeInteger(nowMs) || nowMs < 0
    || !["completed", "failed", "deferred"].includes(outcome.status)
    || (outcome.nextAttemptAt !== undefined && (!Number.isSafeInteger(outcome.nextAttemptAt) || outcome.nextAttemptAt < 0))) {
    return Result.fail("来源恢复结算无效", { code: "RADAR_SOURCE_RETRY_INVALID" });
  }
  const completed = outcome.status === "completed", blocked = !completed && state.attempts >= attemptLimit;
  const delay = calculateRetryDelay({ attempt: state.attempts, baseDelayMs: 60000, maxDelayMs: 300000, backoff: "exponential" });
  return Result.ok({ state: { ...state, status: completed ? "completed" : blocked ? "blocked" : "waiting",
    nextAttemptAt: completed || blocked ? 0 : Math.max(nowMs + delay, outcome.nextAttemptAt || 0),
    lastError: String(outcome.error || "").slice(0, 500), updatedAt: nowMs } });
}
function grantSourceRecoveryAttempt(previous, nowMs, review = {}) {
  const actor = typeof review.actor === "string" ? review.actor.trim() : "";
  const evidence = typeof review.evidence === "string" ? review.evidence.trim() : "";
  const manualGrants = previous?.manualGrants ?? 0;
  const attemptLimit = MAX_ATTEMPTS + manualGrants;
  if (!previous || previous.version !== 1 || previous.status !== "blocked"
    || !Number.isSafeInteger(previous.attempts) || previous.attempts !== attemptLimit
    || !Number.isSafeInteger(manualGrants) || manualGrants < 0 || manualGrants >= MAX_MANUAL_GRANTS
    || !Number.isSafeInteger(nowMs) || nowMs < 0 || !actor || actor.length > 256
    || !evidence || evidence.length > 2000) {
    return Result.fail("来源恢复人工追加条件不满足", { code: "RADAR_SOURCE_RETRY_GRANT_INVALID" });
  }
  return Result.ok({ state: { ...previous, status: "waiting", nextAttemptAt: 0,
    manualGrants: manualGrants + 1, lastGrant: { actor, evidence, at: nowMs }, updatedAt: nowMs } });
}
module.exports = { reserveSourceRecoveryAttempt, finishSourceRecoveryAttempt, grantSourceRecoveryAttempt };
