"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { archiveManifestDigest } = require("../ingest/material/material-archive-integrity.js");
const { validateMaterialArchiveIdentity } = require("../ingest/material/material-archive-identity.js");
const valid = { source: { id: "source", archiveRevision: "revision-1" },
  manifest: { sourceId: "source", archiveFormatVersion: 2, archiveRevision: "revision-1", publicPageCount: 1 },
  archivePath: "/archive/Acme/source--revision-1" };
test("published archive identity binds source, revision, and final directory", () => {
  assert.deepEqual(validateMaterialArchiveIdentity(valid), { ok: true, versioned: true });
  for (const patch of [
    { source: { id: "other", archiveRevision: "revision-1" } },
    { source: { id: "source" } },
    { manifest: { ...valid.manifest, archiveRevision: "revision-2" } },
    { manifest: { ...valid.manifest, archiveFormatVersion: 3 } },
    { manifest: { ...valid.manifest, publicPageCount: -1 } },
    { archivePath: "/archive/source--revision-2" },
    { archivePath: "/archive/.pending-source--revision-1" },
    { archivePath: "/archive/.pending-parent/source--revision-1" },
    { manifest: null },
    { manifest: [] },
    { manifest: {} }
  ]) assert.equal(validateMaterialArchiveIdentity({ ...valid, ...patch }).ok, false, JSON.stringify(patch));
});
test("legacy archives remain explicit unversioned compatibility and cannot claim another source", () => {
  assert.deepEqual(validateMaterialArchiveIdentity({ source: { id: "source" }, manifest: {}, archivePath: "/old" }), { ok: true, versioned: false });
  assert.equal(validateMaterialArchiveIdentity({ source: { id: "source" }, manifest: { sourceId: "other" }, archivePath: "/old" }).ok, false);
  const manifest = { sourceId: "source", archiveFormatVersion: 1, publicPageCount: 0,
    integrity: { algorithm: "sha256", files: {} } };
  manifest.archiveContentHash = archiveManifestDigest(manifest);
  assert.deepEqual(validateMaterialArchiveIdentity({ source: { id: "source" }, manifest, archivePath: "/old" }),
    { ok: true, versioned: false });
  assert.equal(validateMaterialArchiveIdentity({ source: { id: "source", archiveContentHash: "f".repeat(64) }, manifest,
    archivePath: "/old" }).ok, false);
});
