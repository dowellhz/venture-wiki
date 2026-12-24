"use strict";

const GIB = 1024 ** 3;

function getOperationsRetentionConfig(env = process.env) {
  return {
    deploymentArtifacts: {
      mode: readChoice(env.DEPLOY_ARTIFACT_RETENTION_MODE, ["off", "dry-run", "apply"], "dry-run"),
      keepLatestReleases: readInteger(env.DEPLOY_ARTIFACT_KEEP_LATEST_RELEASES, 3, 2, 50),
      maxDeleteGroups: readInteger(env.DEPLOY_ARTIFACT_MAX_DELETE_GROUPS, 20, 0, 200),
      maxDeleteBytes: readInteger(env.DEPLOY_ARTIFACT_MAX_DELETE_BYTES, 10 * GIB, 0, 200 * GIB)
    },
    backup: {
      mode: readChoice(env.BACKUP_RETENTION_MODE, ["off", "dry-run", "apply"], "dry-run"),
      keepLatestRestorePoints: readInteger(env.BACKUP_RETENTION_KEEP_LATEST, 3, 3, 100),
      dailyDays: readInteger(env.BACKUP_RETENTION_DAILY_DAYS, 7, 0, 365),
      weeklyDays: readInteger(env.BACKUP_RETENTION_WEEKLY_DAYS, 28, 0, 730),
      monthlyDays: readInteger(env.BACKUP_RETENTION_MONTHLY_DAYS, 90, 0, 3650),
      keepLatestFileSnapshots: readInteger(env.BACKUP_RETENTION_FILE_KEEP_LATEST, 3, 3, 100),
      fileSnapshotMinAgeDays: readInteger(env.BACKUP_RETENTION_FILE_MIN_AGE_DAYS, 14, 0, 3650),
      timestampUtcOffsetMinutes: readInteger(
        env.BACKUP_RETENTION_TIMESTAMP_UTC_OFFSET_MINUTES,
        480,
        -720,
        840
      ),
      maxDeleteGroups: readInteger(env.BACKUP_RETENTION_MAX_DELETE_GROUPS, 20, 0, 1000),
      maxDeleteBytes: readInteger(env.BACKUP_RETENTION_MAX_DELETE_BYTES, 5 * GIB, 0, 100 * GIB),
      calendar: String(env.BACKUP_RETENTION_CALENDAR || "*-*-* 04:30:00").trim(),
      randomizedDelaySec: String(env.BACKUP_RETENTION_RANDOM_DELAY || "10m").trim()
    },
    journal: {
      mode: readChoice(env.WIKI_JOURNAL_RETENTION_MODE, ["off", "global", "namespace"], "off"),
      namespace: String(env.WIKI_JOURNAL_NAMESPACE || "enterprise-wiki").trim(),
      maxUse: String(env.WIKI_JOURNAL_MAX_USE || "1G").trim(),
      keepFree: String(env.WIKI_JOURNAL_KEEP_FREE || "3G").trim(),
      maxRetentionSec: String(env.WIKI_JOURNAL_MAX_RETENTION || "14day").trim(),
      compress: env.WIKI_JOURNAL_COMPRESS !== "0",
      serviceNames: readList(env.WIKI_JOURNAL_SERVICE_NAMES, ["enterprise-wiki.service"])
    },
    disk: {
      warningPercent: readNumber(env.DEPLOY_DISK_WARNING_PERCENT, 70, 0, 100),
      criticalPercent: readNumber(env.DEPLOY_DISK_CRITICAL_PERCENT, 80, 0, 100),
      blockPercent: readNumber(env.DEPLOY_DISK_BLOCK_PERCENT, 85, 0, 100),
      minFreeBytes: readInteger(env.DEPLOY_DISK_MIN_FREE_BYTES, 5 * GIB, 0, 100 * GIB),
      minBackupEstimateBytes: readInteger(env.DEPLOY_BACKUP_MIN_ESTIMATE_BYTES, 512 * 1024 ** 2, 0, 100 * GIB)
    }
  };
}

function readChoice(value, allowed, fallback) {
  const normalized = String(value || "").trim().toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function readInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || String(value ?? "").trim() === "") return fallback;
  return Math.max(min, Math.min(max, Math.floor(number)));
}

function readNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || String(value ?? "").trim() === "") return fallback;
  return Math.max(min, Math.min(max, number));
}

function readList(value, fallback = []) {
  const values = String(value || "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  return values.length ? Array.from(new Set(values)) : [...fallback];
}

module.exports = {
  GIB,
  getOperationsRetentionConfig,
  readChoice,
  readInteger,
  readList,
  readNumber
};
