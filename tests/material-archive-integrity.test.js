"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { describeArchiveBytes, archiveManifestDigest } = require("../ingest/material/material-archive-integrity.js");
const { validateMaterialArchiveIdentity } = require("../ingest/material/material-archive-identity.js");
test("archive byte descriptors cover UTF-8 bytes and binary attachments", () => {
  assert.deepEqual(describeArchiveBytes("中文"), describeArchiveBytes(Buffer.from("中文")));
  assert.equal(describeArchiveBytes("中文").bytes, 6);
  assert.notEqual(describeArchiveBytes(Buffer.from([0, 1])).sha256, describeArchiveBytes(Buffer.from([0, 2])).sha256);
});
test("manifest digest binds metadata and all file descriptors with stable JSON semantics", () => {
  const manifest = { sourceId: "s", omitted: undefined, integrity: { algorithm: "sha256", files: { "uploaded.md": describeArchiveBytes("body") } } };
  const digest = archiveManifestDigest(manifest);
  assert.equal(archiveManifestDigest(JSON.parse(JSON.stringify(manifest))), digest);
  assert.equal(archiveManifestDigest({ ...manifest, archiveContentHash: digest }), digest);
  assert.notEqual(archiveManifestDigest({ ...manifest, sourceId: "other" }), digest);
  assert.notEqual(archiveManifestDigest({ ...manifest, integrity: { files: {} } }), digest);
});
test("trusted source digest rejects manifest mutation and digest stripping", () => {
  const manifest = { sourceId: "s", archiveFormatVersion: 2, archiveRevision: "r1", publicPageCount: 0,
    integrity: { algorithm: "sha256", files: { "uploaded.md": describeArchiveBytes("body") } } };
  manifest.archiveContentHash = archiveManifestDigest(manifest);
  const input = { source: { id: "s", archiveRevision: "r1", archiveContentHash: manifest.archiveContentHash }, manifest, archivePath: "/archive/s--r1" };
  assert.equal(validateMaterialArchiveIdentity(input).ok, true);
  assert.equal(validateMaterialArchiveIdentity({ ...input, manifest: { ...manifest, title: "tampered" } }).ok, false);
  const { integrity, archiveContentHash, ...stripped } = manifest;
  assert.equal(validateMaterialArchiveIdentity({ ...input, manifest: stripped }).ok, false);
});
