"use strict";

const { Result } = require("../shared/result.js");
const { reserveSourceRecoveryAttempt } = require("./manual-evidence-source-retry-policy.js");

function retireSourceRecoveryRetryState(state, nowMs) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    return Result.fail("来源恢复账本退役时钟无效", { code: "RADAR_SOURCE_RETRY_RETENTION_INVALID" });
  }
  if (state?.retired === true) return Result.ok({ retired: false, state });
  const checked = reserveSourceRecoveryAttempt(state, nowMs);
  if (!checked.ok || !checked.completed || !/^[a-f0-9]{64}$/.test(state?.intentId || "")
    || !["reconcile", "acknowledge"].includes(state?.phase)) {
    return Result.fail("来源恢复账本不满足退役条件", { code: "RADAR_SOURCE_RETRY_RETENTION_INVALID" });
  }
  return Result.ok({ retired: true, state: {
    version: 1,
    retired: true,
    status: "completed",
    intentId: state.intentId,
    phase: state.phase,
    attempts: state.attempts,
    manualGrants: state.manualGrants ?? 0,
    nextAttemptAt: 0,
    ...(state.lastGrant ? { lastGrant: state.lastGrant } : {}),
    retiredAt: nowMs
  } });
}

module.exports = { retireSourceRecoveryRetryState };
