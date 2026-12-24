"use strict";
const { Result } = require("./result.js");

// Observability failures must not invalidate a paid model response.
async function observeModelCall(context, code, run) {
  try {
    return Result.ok({ value: await run() });
  } catch (error) {
    const failure = Result.fail(error, { code, retryable: true });
    recordModelCallWarnings(context, [failure]);
    return failure;
  }
}
function recordModelCallWarnings(context, incoming = []) {
  if (!incoming.length) return;
  const warnings = context.modelCallWarnings ||= [];
  for (const warning of incoming) {
    if (warnings.length < 32) warnings.push({ ...warning });
    else warnings[31].omittedWarnings = (warnings[31].omittedWarnings || 0) + 1;
  }
}
function recordModelResultWarnings(context, result) {
  recordModelCallWarnings(context, result?.modelCallWarnings);
  const settlement = result?.budgetSettlement;
  const code = settlement?.code || "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED";
  if (settlement && settlement.ok !== true && !result.modelCallWarnings?.some(warning => warning.code === code)) {
    recordModelCallWarnings(context, [{ code, error: settlement.error || "模型预算结算未确认", retryable: true }]);
  }
}
module.exports = { observeModelCall, recordModelCallWarnings, recordModelResultWarnings };
