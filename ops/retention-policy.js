"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;

function planBackupRetention(catalog = {}, options = {}) {
  const policy = normalizePolicy(options);
  const nowMs = normalizeNow(options.now);
  const restorePoints = [...(catalog.restorePoints || [])].sort(sortNewestFirst);
  const fileSnapshots = [...(catalog.fileSnapshots || [])].sort(sortNewestFirst);
  const kept = [];
  const deleteCandidates = [];
  const blocked = (catalog.unknown || []).map((artifact) => ({
    ...artifact,
    kind: "unknown",
    reasons: [artifact.reason || "unknown_artifact"]
  }));

  const completePoints = restorePoints.filter((point) => point.complete);
  const keepReasons = buildRestorePointKeepReasons(completePoints, nowMs, policy);
  for (const point of restorePoints) {
    if (!point.complete) {
      blocked.push({ ...point, reasons: ["incomplete_restore_point"] });
      continue;
    }
    const reasons = Array.from(keepReasons.get(point.id) || []);
    if (reasons.length) kept.push({ ...point, reasons });
    else deleteCandidates.push({ ...point, reasons: ["retention_expired"] });
  }

  for (let index = 0; index < fileSnapshots.length; index += 1) {
    const snapshot = fileSnapshots[index];
    const ageMs = nowMs - snapshot.timestampMs;
    const reasons = [];
    if (index < policy.keepLatestFileSnapshots) reasons.push("latest_file_snapshot");
    if (ageMs < 0) reasons.push("future_timestamp");
    else if (ageMs <= policy.fileSnapshotMinAgeDays * DAY_MS) reasons.push("file_snapshot_min_age");
    if (reasons.length) kept.push({ ...snapshot, reasons });
    else deleteCandidates.push({ ...snapshot, reasons: ["retention_expired"] });
  }

  return {
    policy,
    nowMs,
    kept: kept.sort(sortNewestFirst),
    deleteCandidates: deleteCandidates.sort(sortNewestFirst),
    blocked,
    summary: summarize(kept, deleteCandidates, blocked)
  };
}

function buildRestorePointKeepReasons(points, nowMs, policy) {
  const reasons = new Map();
  points.slice(0, policy.keepLatestRestorePoints)
    .forEach((point) => addReason(reasons, point.id, "latest_restore_point"));
  const daily = new Map();
  const weekly = new Map();
  const monthly = new Map();
  for (const point of points) {
    const ageMs = nowMs - point.timestampMs;
    if (ageMs < 0) {
      addReason(reasons, point.id, "future_timestamp");
      continue;
    }
    if (ageMs <= policy.dailyDays * DAY_MS) selectNewest(daily, point.timestamp.slice(0, 8), point);
    else if (ageMs <= policy.weeklyDays * DAY_MS) selectNewest(weekly, isoWeekKey(point.timestampMs), point);
    else if (ageMs <= policy.monthlyDays * DAY_MS) selectNewest(monthly, point.timestamp.slice(0, 6), point);
  }
  for (const point of daily.values()) addReason(reasons, point.id, "daily_restore_point");
  for (const point of weekly.values()) addReason(reasons, point.id, "weekly_restore_point");
  for (const point of monthly.values()) addReason(reasons, point.id, "monthly_restore_point");
  return reasons;
}

function normalizePolicy(options = {}) {
  return {
    keepLatestRestorePoints: integerAtLeast(options.keepLatestRestorePoints, 3, 3),
    dailyDays: positiveInteger(options.dailyDays, 7),
    weeklyDays: positiveInteger(options.weeklyDays, 28),
    monthlyDays: positiveInteger(options.monthlyDays, 90),
    keepLatestFileSnapshots: integerAtLeast(options.keepLatestFileSnapshots, 3, 3),
    fileSnapshotMinAgeDays: positiveInteger(options.fileSnapshotMinAgeDays, 14),
    timestampUtcOffsetMinutes: boundedInteger(options.timestampUtcOffsetMinutes, 0, -720, 840)
  };
}

function normalizeNow(value) {
  if (value instanceof Date) return value.getTime();
  const number = Number(value);
  return Number.isFinite(number) ? number : Date.now();
}

function positiveInteger(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function integerAtLeast(value, fallback, minimum) {
  return Math.max(minimum, positiveInteger(value, fallback));
}

function boundedInteger(value, fallback, minimum, maximum) {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(minimum, Math.min(maximum, number));
}

function isoWeekKey(timestampMs) {
  const date = new Date(timestampMs);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil((((date.getTime() - yearStart) / DAY_MS) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function selectNewest(map, key, point) {
  const current = map.get(key);
  if (!current || point.timestampMs > current.timestampMs) map.set(key, point);
}

function addReason(map, id, reason) {
  const values = map.get(id) || new Set();
  values.add(reason);
  map.set(id, values);
}

function summarize(kept, candidates, blocked) {
  return {
    keptGroups: kept.length,
    candidateGroups: candidates.length,
    blockedGroups: blocked.length,
    candidateBytes: candidates.reduce((sum, item) => sum + (Number(item.totalBytes) || 0), 0)
  };
}

function sortNewestFirst(left, right) {
  return (right.timestampMs || 0) - (left.timestampMs || 0) || String(right.id).localeCompare(String(left.id));
}

module.exports = {
  DAY_MS,
  isoWeekKey,
  planBackupRetention
};
