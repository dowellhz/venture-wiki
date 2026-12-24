"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  DOCUMENT_INPUT_DEFAULT_MAX_BYTES,
  MATERIAL_ARCHIVE_DEFAULT_LIMITS,
  OFFICE_PACKAGE_DEFAULT_LIMITS,
  RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES,
  normalizeDocumentInputMaxBytes,
  normalizeMaterialArchiveLimits,
  normalizeOfficePackageLimits,
  normalizeRadarSourceSnapshotMaxBytes
} = require("../shared/resource-limit-contracts.js");

test("resource limit contracts expose immutable safe defaults", () => {
  assert.equal(normalizeDocumentInputMaxBytes(), DOCUMENT_INPUT_DEFAULT_MAX_BYTES);
  assert.equal(normalizeRadarSourceSnapshotMaxBytes(), RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES);
  assert.deepEqual(normalizeOfficePackageLimits(), OFFICE_PACKAGE_DEFAULT_LIMITS);
  assert.deepEqual(normalizeMaterialArchiveLimits(), MATERIAL_ARCHIVE_DEFAULT_LIMITS);
  assert.equal(Object.isFrozen(OFFICE_PACKAGE_DEFAULT_LIMITS), true);
  assert.equal(Object.isFrozen(MATERIAL_ARCHIVE_DEFAULT_LIMITS), true);
});

test("resource limit contracts reject unsafe values and inconsistent aggregate limits", () => {
  assert.throws(() => normalizeDocumentInputMaxBytes(0), /DOCUMENT_INPUT_MAX_BYTES/);
  assert.throws(() => normalizeRadarSourceSnapshotMaxBytes(17 * 1024 * 1024), /RADAR_SOURCE_SNAPSHOT_MAX_BYTES/);
  assert.throws(() => normalizeOfficePackageLimits({ entryBytes: 9, totalBytes: 8 }), /Office entry limit/);
  assert.throws(() => normalizeMaterialArchiveLimits({ fileBytes: 9, totalBytes: 8 }), /Material archive file limit/);
});
