"use strict";
const { Result } = require("../shared/result.js");
const { validateModelBudgetCheckpoint } = require("./model-call-budget-service.js");
const { RETIRED_MODEL_BUDGET_KIND } = require("./model-budget-retirement.js");

function observeModelBudget(checkpoint) {
  try {
    const retired = checkpoint?.kind === RETIRED_MODEL_BUDGET_KIND;
    if (!checkpoint?.taskId || !checkpoint.limits
      || ["maxCalls", "maxTokens", "maxDurationMs"].some(key => !Number.isSafeInteger(checkpoint.limits[key]) || checkpoint.limits[key] <= 0)) {
      throw new TypeError("Invalid model budget identity or limits");
    }
    const usage = { chargedCalls: 0, chargedTokens: 0, recordedActualTokens: 0,
      knownUsageCalls: 0, unknownUsageCalls: 0, reservedCalls: 0, uncertainCalls: 0,
      succeededWithoutUsageCalls: 0, historicalReservedCalls: 0, historicalReservedTokens: 0 };
    if (retired) {
      if (checkpoint.version !== 2) throw new TypeError("Invalid retired budget version");
      for (const key of ["chargedCalls", "chargedTokens", "recordedActualTokens", "unknownUsageCalls"]) {
        usage[key] = checkpoint[key];
      }
      for (const key of ["reservedCalls", "uncertainCalls"]) {
        usage[key] = checkpoint[key] ?? 0;
      }
    } else {
      validateModelBudgetCheckpoint(checkpoint, checkpoint.taskId, checkpoint.limits);
      for (const call of checkpoint.calls) {
        usage.chargedCalls += 1;
        usage.chargedTokens += call.actualTokens ?? call.reservedTokens;
        if (call.actualTokens != null) usage.recordedActualTokens += call.actualTokens;
        else usage.unknownUsageCalls += 1;
        if (call.status === "reserved") usage.reservedCalls += 1;
        if (call.status === "uncertain") usage.uncertainCalls += 1;
      }
    }
    if (checkpoint.migrationReserve != null) {
      const reserve = checkpoint.migrationReserve;
      if (reserve.version !== 1 || reserve.usageUnknown !== true) throw new TypeError("Invalid migration reserve");
      usage.historicalReservedCalls = reserve.calls;
      usage.historicalReservedTokens = reserve.tokens;
      if (!retired) {
        usage.chargedCalls += reserve.calls;
        usage.chargedTokens += reserve.tokens;
        usage.unknownUsageCalls += reserve.calls;
      }
    }
    usage.knownUsageCalls = usage.chargedCalls - usage.unknownUsageCalls;
    usage.succeededWithoutUsageCalls = usage.unknownUsageCalls - usage.historicalReservedCalls
      - usage.reservedCalls - usage.uncertainCalls;
    usage.conservativeTokens = usage.chargedTokens - usage.recordedActualTokens;
    if (Object.values(usage).some(value => !Number.isSafeInteger(value) || value < 0)
      || usage.historicalReservedTokens > usage.conservativeTokens) throw new TypeError("Invalid budget totals");
    return Result.ok({ taskId: checkpoint.taskId, retired, usage,
      limits: structuredClone(checkpoint.limits) });
  } catch (error) {
    return Result.fail(error, { code: "MODEL_BUDGET_OBSERVATION_INVALID" });
  }
}

module.exports = { observeModelBudget };
