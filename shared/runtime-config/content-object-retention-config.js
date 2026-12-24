"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;

function getContentObjectRetentionConfig(env = process.env) {
  const enabled = readBoolean(env.CONTENT_OBJECT_RETENTION_ENABLED, true,
    "CONTENT_OBJECT_RETENTION_ENABLED");
  return {
    enabled,
    minimumAgeMs: readInteger(env, "CONTENT_OBJECT_RETENTION_DAYS", 30, 7, 3650) * DAY_MS,
    quarantineAgeMs: readInteger(env, "CONTENT_OBJECT_QUARANTINE_DAYS", 30, 7, 3650) * DAY_MS,
    batchSize: readInteger(env, "CONTENT_OBJECT_RETENTION_BATCH", 100, 1, 1000),
    maxBytes: readInteger(env, "CONTENT_OBJECT_RETENTION_MAX_BYTES", 256 * 1024 * 1024,
      1024 * 1024, 4 * 1024 * 1024 * 1024),
    maxReferences: readInteger(env, "CONTENT_OBJECT_RETENTION_MAX_REFERENCES", 100000, 1000, 1000000)
  };
}

function readBoolean(raw, fallback, key) {
  if (raw === undefined || String(raw).trim() === "") return fallback;
  const value = String(raw).trim().toLowerCase();
  if (["true", "1"].includes(value)) return true;
  if (["false", "0"].includes(value)) return false;
  throw new TypeError(`Invalid ${key}`);
}

function readInteger(env, key, fallback, minimum, maximum) {
  const raw = env[key];
  const value = raw === undefined || String(raw).trim() === "" ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`Invalid ${key}`);
  }
  return value;
}

module.exports = { getContentObjectRetentionConfig };
