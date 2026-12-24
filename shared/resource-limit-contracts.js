"use strict";

const DOCUMENT_INPUT_DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const OFFICE_PACKAGE_DEFAULT_LIMITS = Object.freeze({
  inputBytes: 64 * 1024 * 1024,
  entries: 4096,
  entryBytes: 32 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024
});
const MATERIAL_ARCHIVE_DEFAULT_LIMITS = Object.freeze({
  manifestBytes: 1024 * 1024,
  files: 4096,
  fileBytes: 64 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024
});
const OFFICE_PACKAGE_CEILINGS = Object.freeze({
  inputBytes: 128 * 1024 * 1024,
  entries: 10000,
  entryBytes: 64 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024
});
const MATERIAL_ARCHIVE_CEILINGS = Object.freeze({
  manifestBytes: 128 * 1024 * 1024,
  files: 100000,
  fileBytes: 128 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024
});

function normalizeDocumentInputMaxBytes(value = DOCUMENT_INPUT_DEFAULT_MAX_BYTES) {
  return normalizePositiveInteger(value, 128 * 1024 * 1024, "DOCUMENT_INPUT_MAX_BYTES");
}

function normalizeRadarSourceSnapshotMaxBytes(value = RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES) {
  return normalizePositiveInteger(value, 16 * 1024 * 1024, "RADAR_SOURCE_SNAPSHOT_MAX_BYTES");
}

function normalizeOfficePackageLimits(input = {}) {
  const limits = normalizeLimitObject(input, OFFICE_PACKAGE_DEFAULT_LIMITS, OFFICE_PACKAGE_CEILINGS, {
    inputBytes: "OFFICE_PACKAGE_INPUT_MAX_BYTES",
    entries: "OFFICE_PACKAGE_MAX_ENTRIES",
    entryBytes: "OFFICE_PACKAGE_ENTRY_MAX_BYTES",
    totalBytes: "OFFICE_PACKAGE_TOTAL_MAX_BYTES"
  });
  if (limits.entryBytes > limits.totalBytes) throw new TypeError("Office entry limit exceeds total limit");
  return Object.freeze(limits);
}

function normalizeMaterialArchiveLimits(input = {}) {
  const limits = normalizeLimitObject(input, MATERIAL_ARCHIVE_DEFAULT_LIMITS, MATERIAL_ARCHIVE_CEILINGS, {
    manifestBytes: "MATERIAL_ARCHIVE_MANIFEST_MAX_BYTES",
    files: "MATERIAL_ARCHIVE_MAX_FILES",
    fileBytes: "MATERIAL_ARCHIVE_FILE_MAX_BYTES",
    totalBytes: "MATERIAL_ARCHIVE_TOTAL_MAX_BYTES"
  });
  if (limits.fileBytes > limits.totalBytes) throw new TypeError("Material archive file limit exceeds total limit");
  return Object.freeze(limits);
}

function normalizeLimitObject(input, defaults, ceilings, names) {
  return Object.fromEntries(Object.keys(defaults).map(field => [
    field,
    normalizePositiveInteger(input[field] ?? defaults[field], ceilings[field], names[field])
  ]));
}

function normalizePositiveInteger(value, ceiling, name) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > ceiling) throw new TypeError(`Invalid ${name}`);
  return value;
}

module.exports = {
  DOCUMENT_INPUT_DEFAULT_MAX_BYTES,
  MATERIAL_ARCHIVE_DEFAULT_LIMITS,
  OFFICE_PACKAGE_DEFAULT_LIMITS,
  RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES,
  normalizeDocumentInputMaxBytes,
  normalizeMaterialArchiveLimits,
  normalizeOfficePackageLimits,
  normalizeRadarSourceSnapshotMaxBytes
};
