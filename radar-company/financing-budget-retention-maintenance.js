"use strict";
const { Result } = require("../shared/result.js");

function createFinancingBudgetRetentionMaintenance({ store, config }) {
  async function run(dryRun) {
    if (!config || typeof config.enabled !== "boolean") throw new TypeError("Budget retention config required");
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const method = dryRun ? "readRadarModelBudgetRetentionPreview" : "runRadarModelBudgetRetention";
    if (typeof store?.[method] !== "function") {
      throw Object.assign(new Error("Budget retention storage capability is unavailable"), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
    }
    const result = await store[method]({ minimumAgeMs: config.minimumAgeMs, limit: config.limit });
    if (!result?.ok) throw Object.assign(new Error(result?.error || "Budget retention was not confirmed"), {
      code: result?.code || "RADAR_BUDGET_RETENTION_UNCONFIRMED"
    });
    return Result.ok({ ...result, policy: { minimumAgeMs: config.minimumAgeMs, limit: config.limit } });
  }
  return { preview: () => run(true), cleanup: () => run(false) };
}

module.exports = { createFinancingBudgetRetentionMaintenance };
