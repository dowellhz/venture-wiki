"use strict";
const { Result } = require("../shared/result.js");
function createFinancingArtifactRetentionMaintenance({ store, config }) {
  async function run(dryRun) {
    if (!config || typeof config.enabled !== "boolean") throw new TypeError("Artifact retention config required");
    if (!config.enabled) return Result.ok({ skipped: true, reason: "disabled" });
    const method = dryRun ? "readTaskArtifactRetentionPreview" : "cleanupTaskArtifacts";
    if (typeof store?.[method] !== "function") throw Object.assign(new Error("Artifact retention storage capability unavailable"), {
      code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE"
    });
    const policy = { minimumAgeMs: config.minimumAgeMs, limit: config.limit, maxBytes: config.maxBytes };
    const result = await store[method](policy);
    if (!result?.ok) throw Object.assign(new Error(result?.error || "Artifact retention was not confirmed"), {
      code: result?.code || "TASK_ARTIFACT_RETENTION_UNCONFIRMED"
    });
    return Result.ok({ ...result, policy });
  }
  return { preview: () => run(true), cleanup: () => run(false) };
}
module.exports = { createFinancingArtifactRetentionMaintenance };
