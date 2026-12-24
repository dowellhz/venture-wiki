"use strict";
const { Result } = require("../shared/result.js");
const { validateModelBudgetCheckpoint } = require("./model-call-budget-service.js");

const RETIRED_MODEL_BUDGET_KIND = "retired-model-budget";

function retireModelBudgetCheckpoint(checkpoint, { nowMs, fingerprint, allowIncomplete = false } = {}) {
  if (checkpoint?.kind === RETIRED_MODEL_BUDGET_KIND) return Result.ok({ retired: false, checkpoint });
  try {
    if (!checkpoint?.taskId || !checkpoint.limits
      || ["maxCalls", "maxTokens", "maxDurationMs"].some(key => !Number.isSafeInteger(checkpoint.limits[key]) || checkpoint.limits[key] <= 0)) {
      throw new TypeError("Invalid model budget limits");
    }
    validateModelBudgetCheckpoint(checkpoint, checkpoint.taskId, checkpoint.limits);
  } catch (error) {
    return Result.fail(error, { code: "MODEL_BUDGET_RETIREMENT_INVALID" });
  }
  if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(checkpoint.startedAt + checkpoint.limits.maxDurationMs)
    || typeof fingerprint !== "string" || !fingerprint) return Result.fail("Invalid retirement context", { code: "MODEL_BUDGET_RETIREMENT_INVALID" });
  const incomplete = checkpoint.calls.filter(call => call.status !== "succeeded");
  if (nowMs < checkpoint.startedAt + checkpoint.limits.maxDurationMs || (incomplete.length && allowIncomplete !== true)) {
    return Result.ok({ retired: false });
  }
  const operations = Object.create(null);
  let tokens = 0;
  let recordedActualTokens = 0;
  let unknownUsageCalls = checkpoint.migrationReserve?.calls || 0;
  let reservedCalls = 0, uncertainCalls = 0;
  for (const call of checkpoint.calls) {
    const charged = call.actualTokens ?? call.reservedTokens;
    const summary = operations[call.operation] || { calls: 0, chargedTokens: 0 };
    summary.calls += 1;
    summary.chargedTokens += charged;
    operations[call.operation] = summary;
    tokens += charged;
    if (call.actualTokens == null) unknownUsageCalls += 1;
    else recordedActualTokens += call.actualTokens;
    if (call.status === "reserved") reservedCalls += 1;
    if (call.status === "uncertain") uncertainCalls += 1;
    if (!Number.isSafeInteger(tokens)) return Result.fail("Budget total overflow", { code: "MODEL_BUDGET_RETIREMENT_INVALID" });
  }
  const chargedCalls = checkpoint.calls.length + (checkpoint.migrationReserve?.calls || 0);
  const chargedTokens = tokens + (checkpoint.migrationReserve?.tokens || 0);
  if (!Number.isSafeInteger(chargedCalls) || !Number.isSafeInteger(chargedTokens)) {
    return Result.fail("Budget total overflow", { code: "MODEL_BUDGET_RETIREMENT_INVALID" });
  }
  return Result.ok({ retired: true, checkpoint: {
    version: 2, kind: RETIRED_MODEL_BUDGET_KIND, taskId: checkpoint.taskId,
    startedAt: checkpoint.startedAt, limits: structuredClone(checkpoint.limits), retiredAt: nowMs,
    sourceFingerprint: fingerprint, chargedCalls, chargedTokens, recordedActualTokens, unknownUsageCalls, operations,
    reservedCalls, uncertainCalls,
    operationBudgets: structuredClone(checkpoint.operationBudgets || {}),
    migrationReserve: structuredClone(checkpoint.migrationReserve || null),
    migration: structuredClone(checkpoint.migration || null)
  } });
}

module.exports = { retireModelBudgetCheckpoint, RETIRED_MODEL_BUDGET_KIND };
