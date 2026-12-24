"use strict";
const SETTINGS = Object.freeze({
  maxCalls: ["INDEX_MODEL_BUDGET_MAX_CALLS", 64],
  maxTokens: ["INDEX_MODEL_BUDGET_MAX_TOKENS", 2000000],
  maxDurationMs: ["INDEX_MODEL_BUDGET_DURATION_MS", 172800000],
  outputTokenLimit: ["INDEX_MODEL_OUTPUT_TOKEN_LIMIT", 8192]
});
function getIndexModelBudgetConfig(env = process.env) {
  return Object.fromEntries(Object.entries(SETTINGS).map(([field, [key, fallback]]) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER / 2) throw new TypeError(`Invalid ${key}`);
    return [field, value];
  }));
}
module.exports = { getIndexModelBudgetConfig };
