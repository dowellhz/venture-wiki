"use strict";

const DEFAULTS = Object.freeze({ maxCalls: 256, maxTokens: 4000000, maxDurationMs: 172800000, outputTokenLimit: 8192 });
const KEYS = Object.freeze({ maxCalls: "FINANCING_RADAR_MODEL_BUDGET_MAX_CALLS",
  maxTokens: "FINANCING_RADAR_MODEL_BUDGET_MAX_TOKENS", maxDurationMs: "FINANCING_RADAR_MODEL_BUDGET_DURATION_MS",
  outputTokenLimit: "FINANCING_RADAR_MODEL_OUTPUT_TOKEN_LIMIT" });

function getFinancingRadarModelBudgetConfig(env = process.env) {
  return Object.fromEntries(Object.entries(KEYS).map(([field, key]) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? DEFAULTS[field] : Number(raw);
    if (!Number.isSafeInteger(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER / 2) {
      throw new TypeError(`Invalid ${key}`);
    }
    return [field, value];
  }));
}

function getFinancingRadarModelBudgetRetentionConfig(env = process.env) {
  const flag = String(env.FINANCING_RADAR_MODEL_BUDGET_RETENTION_ENABLED ?? "true").trim().toLowerCase();
  if (!["", "true", "false", "1", "0"].includes(flag)) throw new TypeError("Invalid FINANCING_RADAR_MODEL_BUDGET_RETENTION_ENABLED");
  const read = (key, fallback, maximum) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`Invalid ${key}`);
    return value;
  };
  return {
    enabled: !["false", "0"].includes(flag),
    minimumAgeMs: read("FINANCING_RADAR_MODEL_BUDGET_RETENTION_DAYS", 30, 3650) * 86400000,
    limit: read("FINANCING_RADAR_MODEL_BUDGET_RETENTION_BATCH", 100, 1000)
  };
}

module.exports = { getFinancingRadarModelBudgetConfig, getFinancingRadarModelBudgetRetentionConfig,
  RADAR_MODEL_BUDGET_ENV_KEYS: Object.values(KEYS) };
