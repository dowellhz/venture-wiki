"use strict";

const { Result } = require("../shared/result.js");

function createManualEvidenceSourceRetryRetentionMaintenance({ store, config }) {
  async function run(dryRun) {
    if (!config || typeof config.enabled !== "boolean") throw new TypeError("Source retry retention config required");
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const method = dryRun ? "readManualEvidenceSourceRetryRetentionPreview" : "runManualEvidenceSourceRetryRetention";
    if (typeof store?.[method] !== "function") {
      throw Object.assign(new Error("Source retry retention storage capability is unavailable"), {
        code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE"
      });
    }
    const result = await store[method]({ minimumAgeMs: config.minimumAgeMs, limit: config.limit });
    if (!result?.ok) throw Object.assign(new Error(result?.error || "Source retry retention was not confirmed"), {
      code: result?.code || "RADAR_SOURCE_RETRY_RETENTION_UNCONFIRMED"
    });
    return Result.ok({ ...result, policy: { minimumAgeMs: config.minimumAgeMs, limit: config.limit } });
  }
  return { preview: () => run(true), cleanup: () => run(false) };
}

module.exports = { createManualEvidenceSourceRetryRetentionMaintenance };
