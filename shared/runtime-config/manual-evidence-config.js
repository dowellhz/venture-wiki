"use strict";
function getManualEvidenceTimeLimits(env = process.env) {
  const read = (key, fallback, max) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new TypeError(`Invalid ${key}`);
    return value;
  };
  return { maxActiveMs: read("RADAR_MANUAL_EVIDENCE_MAX_ACTIVE_MS", 30 * 60 * 1000, 24 * 60 * 60 * 1000),
    maxAttemptMs: read("RADAR_MANUAL_EVIDENCE_MAX_ATTEMPT_MS", 5 * 60 * 1000, 15 * 60 * 1000) };
}
function getManualEvidenceSourceRetryRetentionConfig(env = process.env) {
  const flag = String(env.FINANCING_RADAR_SOURCE_RETRY_RETENTION_ENABLED ?? "true").trim().toLowerCase();
  if (!["", "true", "false", "1", "0"].includes(flag)) {
    throw new TypeError("Invalid FINANCING_RADAR_SOURCE_RETRY_RETENTION_ENABLED");
  }
  const read = (key, fallback, maximum) => {
    const raw = env[key];
    const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`Invalid ${key}`);
    return value;
  };
  return { enabled: !["false", "0"].includes(flag),
    minimumAgeMs: read("FINANCING_RADAR_SOURCE_RETRY_RETENTION_DAYS", 30, 3650) * 86400000,
    limit: read("FINANCING_RADAR_SOURCE_RETRY_RETENTION_BATCH", 100, 1000) };
}
module.exports = { getManualEvidenceTimeLimits, getManualEvidenceSourceRetryRetentionConfig };
