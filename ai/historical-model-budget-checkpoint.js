"use strict";
const { Result } = require("../shared/result.js");

function createHistoricalModelBudgetCheckpoint({ taskId, policy, nowMs = Date.now(), historicalDates = [], history = {}, actor }) {
    const at = nowMs;
    if (!taskId || !Number.isSafeInteger(at) || at < 0
      || ["maxCalls", "maxTokens", "maxDurationMs", "outputTokenLimit"].some(key =>
        !Number.isSafeInteger(policy?.[key]) || policy[key] <= 0 || policy[key] > Number.MAX_SAFE_INTEGER / 2)) {
      return Result.fail("模型预算初始化策略无效", { code: "MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false });
    }
    const previousAt = historicalDates.map(value => Date.parse(value || ""))
      .filter(value => Number.isFinite(value) && value >= 0 && value <= at);
    const startedAt = Math.min(at, ...previousAt);
    const maxDurationMs = at - startedAt + policy.maxDurationMs;
    if (!Number.isSafeInteger(maxDurationMs) || !Number.isSafeInteger(at + policy.maxDurationMs)) return Result.fail("模型预算时限无效", {
      code: "MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false
    });
    return Result.ok({ checkpoint: {
      version: 1, taskId, startedAt, calls: [], requestOutputTokenLimit: policy.outputTokenLimit,
      limits: { maxCalls: policy.maxCalls * 2, maxTokens: policy.maxTokens * 2, maxDurationMs },
      migrationReserve: { version: 1, calls: policy.maxCalls, tokens: policy.maxTokens, usageUnknown: true },
      migration: { version: 1, migratedAt: at, actor,
        history: { ...history, usageUnknown: true },
        recoveryGrant: { id: "initial-bounded-recovery-v1", issuedAt: at, expiresAt: at + policy.maxDurationMs,
          maxCalls: policy.maxCalls, maxTokens: policy.maxTokens,
          reason: "Preserve unknown historical usage and grant one bounded recovery window" }
      }
    } });
}
module.exports = { createHistoricalModelBudgetCheckpoint };
