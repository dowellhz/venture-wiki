"use strict";
const { Result } = require("../shared/result.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { validateModelBudgetCheckpoint } = require("./model-call-budget-service.js");

function validateModelBudgetWrite(previous, next, { taskId, attemptId } = {}) {
  try {
    if (!taskId || !attemptId) throw new Error("Budget write execution identity required");
    validateModelBudgetCheckpoint(previous, taskId, previous?.limits);
    validateModelBudgetCheckpoint(next, taskId, previous.limits);
    const envelope = value => Object.fromEntries(Object.entries(value)
      .filter(([key]) => !["calls", "operationBudgets", "updatedAt"].includes(key)));
    if (!same(envelope(previous), envelope(next))) throw new Error("Original budget policy or history cannot change");
    if (next.calls.length < previous.calls.length) throw new Error("Budget call history cannot shrink");
    for (let i = 0; i < previous.calls.length; i++) {
      const before = previous.calls[i], after = next.calls[i];
      if (same(before, after)) continue;
      if (before.attemptId !== attemptId || before.status === "succeeded") throw new Error("Another attempt or terminal call cannot change");
      const fixed = value => Object.fromEntries(Object.entries(value)
        .filter(([key]) => !["status", "actualTokens", "completedAt"].includes(key)));
      if (!same(fixed(before), fixed(after)) || !["uncertain", "succeeded"].includes(after.status)
        || !Number.isSafeInteger(after.completedAt) || after.completedAt < before.startedAt) {
        throw new Error("Model call reservation cannot be replaced or regressed");
      }
    }
    for (const call of next.calls.slice(previous.calls.length)) {
      if (call.attemptId !== attemptId || call.status !== "reserved" || call.actualTokens != null || call.completedAt != null) {
        throw new Error("New calls require an owned unsettled reservation");
      }
    }
    if (next.calls.length > previous.calls.length) {
      const consumed = next.calls.reduce((sum, call) => sum + (call.status === "succeeded" && call.actualTokens != null
        ? call.actualTokens : call.reservedTokens), next.migrationReserve?.tokens || 0);
      if (next.calls.length + (next.migrationReserve?.calls || 0) > next.limits.maxCalls
        || consumed > next.limits.maxTokens) throw new Error("New reservations exceed original budget");
      for (const call of next.calls.slice(previous.calls.length)) {
        const stage = next.operationBudgets?.[call.operation];
        if (call.startedAt - next.startedAt >= next.limits.maxDurationMs
          || (stage && next.calls.filter(item => item.operation === call.operation).length + stage.historicalCalls > stage.maxCalls)) {
          throw new Error("New reservation exceeds original time or operation budget");
        }
      }
    }
    for (const [key, before] of Object.entries(previous.operationBudgets || {})) {
      const after = next.operationBudgets?.[key];
      if (!after || after.maxCalls > before.maxCalls || after.historicalCalls < before.historicalCalls) {
        throw new Error("Operation budget history cannot be removed or loosened");
      }
    }
    if (next.updatedAt !== undefined && (!Number.isSafeInteger(next.updatedAt)
      || next.updatedAt < (previous.updatedAt ?? previous.startedAt))) throw new Error("Budget timestamp cannot regress");
    if (previous.updatedAt !== undefined && next.updatedAt === undefined) throw new Error("Budget timestamp cannot be removed");
    return Result.ok();
  } catch (error) {
    return Result.fail(error, { code: "MODEL_BUDGET_WRITE_INVALID", retryable: false });
  }
}
const same = (a, b) => stableSerialize(a) === stableSerialize(b);
module.exports = { validateModelBudgetWrite };
