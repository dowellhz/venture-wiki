"use strict";

const { Result } = require("../shared/result.js");

function createFinancingExecutionReceiptRetentionMaintenance({ store, config }) {
  async function run(dryRun) {
    if (!config || typeof config.enabled !== "boolean") throw new TypeError("Execution receipt retention config required");
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const method = dryRun
      ? "readRadarExecutionReceiptRetentionPreview"
      : "cleanupRadarExecutionReceipts";
    if (typeof store?.[method] !== "function") {
      throw Object.assign(new Error("Execution receipt retention storage capability unavailable"), {
        code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE"
      });
    }
    const policy = { minimumAgeMs: config.minimumAgeMs, limit: config.limit };
    const result = await store[method](policy);
    if (!result?.ok) throw Object.assign(new Error(result?.error || "Execution receipt retention was not confirmed"), {
      code: result?.code || "RADAR_EXECUTION_RECEIPT_RETENTION_UNCONFIRMED"
    });
    return Result.ok({ ...result, policy });
  }

  return { preview: () => run(true), cleanup: () => run(false) };
}

module.exports = { createFinancingExecutionReceiptRetentionMaintenance };
