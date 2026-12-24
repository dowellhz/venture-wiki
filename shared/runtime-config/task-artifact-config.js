"use strict";
const TASK_ARTIFACT_DEFAULTS = Object.freeze({ maxArtifactBytes: 16 * 1024 * 1024, maxTaskBytes: 64 * 1024 * 1024, maxArtifacts: 256 });
const TASK_ARTIFACT_MAXIMUMS = Object.freeze({ maxArtifactBytes: 64 * 1024 * 1024, maxTaskBytes: 1024 * 1024 * 1024, maxArtifacts: 4096 });
const KEYS = Object.freeze({ maxArtifactBytes: "TASK_ARTIFACT_MAX_BYTES", maxTaskBytes: "TASK_ARTIFACT_TASK_MAX_BYTES", maxArtifacts: "TASK_ARTIFACT_TASK_MAX_COUNT" });

function validateTaskArtifactLimits(limits) {
  for (const key of Object.keys(KEYS)) {
    if (!Number.isSafeInteger(limits?.[key]) || limits[key] < 1 || limits[key] > TASK_ARTIFACT_MAXIMUMS[key]) {
      throw new TypeError(`Invalid task artifact limits: ${KEYS[key]}`);
    }
  }
  if (limits.maxArtifactBytes > limits.maxTaskBytes) throw new TypeError("Invalid task artifact limits: single artifact exceeds task capacity");
  return Object.fromEntries(Object.keys(KEYS).map(key => [key, limits[key]]));
}
function getTaskArtifactConfig(env = process.env) {
  return validateTaskArtifactLimits(Object.fromEntries(Object.entries(KEYS).map(([key, name]) => {
    const raw = env[name];
    return [key, raw === undefined || String(raw).trim() === "" ? TASK_ARTIFACT_DEFAULTS[key] : Number(raw)];
  })));
}
function getTaskArtifactRetentionConfig(env = process.env) {
  const flag = String(env.TASK_ARTIFACT_RETENTION_ENABLED ?? "true").trim().toLowerCase();
  if (!["", "true", "false", "1", "0"].includes(flag)) throw new TypeError("Invalid TASK_ARTIFACT_RETENTION_ENABLED");
  const read = (key, fallback, min, max) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError(`Invalid ${key}`);
    return value;
  };
  return { enabled: !["false", "0"].includes(flag),
    minimumAgeMs: read("TASK_ARTIFACT_RETENTION_DAYS", 30, 1, 3650) * 86400000,
    limit: read("TASK_ARTIFACT_RETENTION_BATCH", 10, 1, 100),
    maxBytes: read("TASK_ARTIFACT_RETENTION_MAX_BYTES", 67108864, 67108864, 1073741824) };
}
module.exports = { getTaskArtifactRetentionConfig, getTaskArtifactConfig, validateTaskArtifactLimits, TASK_ARTIFACT_DEFAULTS, TASK_ARTIFACT_MAXIMUMS };
