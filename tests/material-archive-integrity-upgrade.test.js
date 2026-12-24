"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createMaterialArchiveIntegrityUpgrade } = require("../ingest/material/material-archive-integrity-upgrade.js");
const { verifyPublishedMaterialArchive } = require("../ingest/material/material-archive-recovery.js");
const { readMaterialArchiveManifest } = require("../ingest/material/material-archive-manifest-reader.js");

function fixture({ withManifest = true, incomplete = false } = {}) {
  const root = path.resolve("/archive/legacy-source");
  const files = new Map([
    [path.join(root, "uploaded.md"), Buffer.from("uploaded\n")],
    ...(!incomplete ? [[path.join(root, "cleaned.md"), Buffer.from("cleaned\n")]] : []),
    ...(withManifest ? [[path.join(root, "manifest.json"), Buffer.from(JSON.stringify({
      sourceId: "source-1", companyName: "Acme", publicPageCount: 0
    }))]] : [])
  ]);
  const fileSystem = {
    async readdir(dir) {
      const prefix = `${dir}${path.sep}`;
      const names = [...files.keys()].filter(name => name.startsWith(prefix)
        && !name.slice(prefix.length).includes(path.sep)).map(name => path.basename(name));
      return names.map(name => ({ name, isDirectory: () => false, isFile: () => true }));
    },
    async writeFile(name, value, options) {
      if (options?.flag === "wx" && files.has(name)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
      files.set(name, Buffer.from(value));
    },
    async rename(from, to) {
      const value = files.get(from);
      if (!value) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      files.set(to, value); files.delete(from);
    },
    async rm(name) { files.delete(name); }
  };
  const readBytes = async (name, maxBytes) => {
    const value = files.get(name);
    if (!value) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    if (value.length > maxBytes) throw Object.assign(new Error("large"), { code: "FILE_TOO_LARGE" });
    return Buffer.from(value);
  };
  const upgrade = createMaterialArchiveIntegrityUpgrade({ fileSystem, readBytes, createId: () => "upgrade" });
  return { root, files, readBytes, upgrade, source: { id: "source-1", title: "Acme", archivePath: root } };
}

test("legacy archive upgrade seals existing bytes before the database receipt is bound", async () => {
  const f = fixture();
  const prepared = await f.upgrade.prepare(f.source);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.plan.fileCount, 2);
  assert.equal(prepared.plan.manifest.archiveFormatVersion, 1);
  assert.equal(prepared.plan.manifest.integrity.algorithm, "sha256");

  const published = await f.upgrade.publish(prepared.plan);
  assert.equal(published.ok, true);
  assert.equal(published.archiveContentHash, prepared.plan.archiveContentHash);
  assert.equal([...f.files.keys()].some(name => name.includes(".pending-integrity-")), false);
  const resumed = await f.upgrade.prepare(f.source);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.plan.alreadyPublished, true);
  assert.equal((await f.upgrade.publish(resumed.plan)).recoveredFromPublishedManifest, true);

  const verifiedBeforeReceipt = await verifyPublishedMaterialArchive({ source: f.source,
    readManifest: (archivePath, options) => readMaterialArchiveManifest(archivePath, { ...options, readBytes: f.readBytes }),
    readSnapshot: input => require("../ingest/material/material-archive-snapshot.js")
      .readMaterialArchiveSnapshot({ ...input, readBytes: f.readBytes }) });
  assert.equal(verifiedBeforeReceipt.ok, true);
  const verifiedAfterReceipt = await verifyPublishedMaterialArchive({
    source: { ...f.source, archiveContentHash: published.archiveContentHash },
    readManifest: (archivePath, options) => readMaterialArchiveManifest(archivePath, { ...options, readBytes: f.readBytes }),
    readSnapshot: input => require("../ingest/material/material-archive-snapshot.js")
      .readMaterialArchiveSnapshot({ ...input, readBytes: f.readBytes })
  });
  assert.equal(verifiedAfterReceipt.ok, true);
});

test("legacy archive upgrade refuses incomplete inputs and changed manifests", async () => {
  const incomplete = fixture({ incomplete: true });
  assert.equal((await incomplete.upgrade.prepare(incomplete.source)).code, "MATERIAL_ARCHIVE_UPGRADE_INCOMPLETE");

  const changed = fixture();
  const prepared = await changed.upgrade.prepare(changed.source);
  changed.files.set(path.join(changed.root, "manifest.json"), Buffer.from('{"changed":true}'));
  const result = await changed.upgrade.publish(prepared.plan);
  assert.equal(result.code, "MATERIAL_ARCHIVE_UPGRADE_CONFLICT");
  assert.equal(JSON.parse(changed.files.get(path.join(changed.root, "manifest.json"))).changed, true);
});

test("legacy archive without a manifest receives a self-contained sealed manifest", async () => {
  const f = fixture({ withManifest: false });
  const prepared = await f.upgrade.prepare(f.source);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.plan.originalManifestDigest, "missing");
  assert.equal((await f.upgrade.publish(prepared.plan)).ok, true);
  assert.equal(JSON.parse(f.files.get(path.join(f.root, "manifest.json"))).sourceId, "source-1");
});
