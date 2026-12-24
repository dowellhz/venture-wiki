"use strict";

const BACKUP_PATTERNS = Object.freeze({
  postgres: /^postgres-(\d{8}-\d{6})\.dump$/,
  checksum: /^postgres-(\d{8}-\d{6})\.dump\.sha256$/,
  state: /^state-(\d{8}-\d{6})\.json$/,
  files: /^files-(\d{8}-\d{6})\.tar\.gz$/
});

function catalogBackupArtifacts(entries = [], options = {}) {
  const restorePointMap = new Map();
  const fileSnapshots = [];
  const unknown = [];

  for (const rawEntry of entries || []) {
    const entry = normalizeEntry(rawEntry);
    const match = matchArtifact(entry.name);
    if (!entry.isFile || entry.isSymbolicLink || !match) {
      unknown.push({ ...entry, reason: entry.isSymbolicLink ? "symbolic_link" : "unknown_artifact" });
      continue;
    }
    const timestampMs = parseBackupTimestamp(match.timestamp, options);
    if (!Number.isFinite(timestampMs)) {
      unknown.push({ ...entry, reason: "invalid_timestamp" });
      continue;
    }
    if (match.kind === "files") {
      fileSnapshots.push(createSnapshot(entry, match.timestamp, timestampMs));
      continue;
    }
    const point = restorePointMap.get(match.timestamp) || createRestorePoint(match.timestamp, timestampMs);
    point[match.kind] = entry;
    point.files.push(entry);
    point.totalBytes += entry.size;
    restorePointMap.set(match.timestamp, point);
  }

  const restorePoints = Array.from(restorePointMap.values())
    .map((point) => ({ ...point, complete: Boolean(point.postgres && point.checksum) }))
    .sort(sortNewestFirst);
  fileSnapshots.sort(sortNewestFirst);
  unknown.sort((left, right) => left.name.localeCompare(right.name));
  return { restorePoints, fileSnapshots, unknown };
}

function matchArtifact(name) {
  for (const [kind, pattern] of Object.entries(BACKUP_PATTERNS)) {
    const match = String(name || "").match(pattern);
    if (match) return { kind, timestamp: match[1] };
  }
  return null;
}

function parseBackupTimestamp(value, options = {}) {
  const match = String(value || "").match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  if (!match) return Number.NaN;
  const parts = match.slice(1).map(Number);
  const calendarTimestampMs = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
  const date = new Date(calendarTimestampMs);
  const actual = [
    date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()
  ];
  if (!actual.every((part, index) => part === parts[index])) return Number.NaN;
  const utcOffsetMinutes = normalizeUtcOffsetMinutes(options.timestampUtcOffsetMinutes);
  return calendarTimestampMs - utcOffsetMinutes * 60 * 1000;
}

function normalizeUtcOffsetMinutes(value) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number >= -720 && number <= 840 ? number : 0;
}

function normalizeEntry(entry = {}) {
  return {
    name: String(entry.name || "").trim(),
    path: String(entry.path || "").trim(),
    size: Math.max(0, Number(entry.size) || 0),
    mtimeMs: Number(entry.mtimeMs) || 0,
    isFile: entry.isFile !== false,
    isSymbolicLink: entry.isSymbolicLink === true
  };
}

function createRestorePoint(timestamp, timestampMs) {
  return {
    id: `postgres:${timestamp}`,
    kind: "postgres",
    timestamp,
    timestampMs,
    postgres: null,
    checksum: null,
    state: null,
    files: [],
    totalBytes: 0,
    complete: false
  };
}

function createSnapshot(entry, timestamp, timestampMs) {
  return {
    id: `files:${timestamp}`,
    kind: "files",
    timestamp,
    timestampMs,
    files: [entry],
    totalBytes: entry.size,
    complete: true
  };
}

function sortNewestFirst(left, right) {
  return right.timestampMs - left.timestampMs || right.id.localeCompare(left.id);
}

module.exports = {
  BACKUP_PATTERNS,
  catalogBackupArtifacts,
  matchArtifact,
  parseBackupTimestamp
};
