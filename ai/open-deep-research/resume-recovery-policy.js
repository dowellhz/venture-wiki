"use strict";

const { Result } = require("../../shared/result.js");
const { isMissingOpenDeepResearchState } = require("./http-error.js");

const DEFAULT_MAX_MISSING_STATE_RECOVERIES = 1;
const RECOVERY_EXHAUSTED_CODE = "OPEN_DEEP_RESEARCH_RECOVERY_EXHAUSTED";

function decideMissingStateRecovery({
  error,
  resume = null,
  maxRecoveries = DEFAULT_MAX_MISSING_STATE_RECOVERIES
} = {}) {
  if (!isMissingOpenDeepResearchState(error)) {
    return Result.fail(error || "Open Deep Research 恢复失败", {
      matched: false,
      code: error?.code || ""
    });
  }
  const previousThreadId = String(resume?.threadId || "").trim();
  const previousRunId = String(resume?.runId || "").trim();
  const recoveryCount = normalizeRecoveryCount(resume?.recoveryCount);
  const recoveryLimit = normalizeRecoveryLimit(maxRecoveries);
  if (!previousThreadId) {
    return Result.fail("Open Deep Research checkpoint 缺少 threadId，不能执行状态恢复", {
      matched: true,
      code: RECOVERY_EXHAUSTED_CODE,
      recoveryCount,
      recoveryLimit
    });
  }
  if (recoveryCount >= recoveryLimit) {
    return Result.fail(
      `Open Deep Research checkpoint 已丢失，自动恢复次数已达上限 ${recoveryLimit}`,
      {
        matched: true,
        code: RECOVERY_EXHAUSTED_CODE,
        recoveryCount,
        recoveryLimit,
        previousThreadId,
        previousRunId
      }
    );
  }
  return Result.ok({
    matched: true,
    recoveryCount: recoveryCount + 1,
    recoveryLimit,
    recoveryReason: "remote_checkpoint_missing",
    previousThreadId,
    previousRunId
  });
}

function normalizeRecoveryCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
}

function normalizeRecoveryLimit(value) {
  const limit = Number(value);
  return Number.isFinite(limit) && limit >= 0
    ? Math.floor(limit)
    : DEFAULT_MAX_MISSING_STATE_RECOVERIES;
}

module.exports = {
  DEFAULT_MAX_MISSING_STATE_RECOVERIES,
  RECOVERY_EXHAUSTED_CODE,
  decideMissingStateRecovery
};
