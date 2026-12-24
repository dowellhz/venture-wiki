"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readMaterialArchiveManifest } = require("../ingest/material/material-archive-manifest-reader.js");
const { readArchiveBytes } = require("../ingest/material/material-archive-snapshot.js");
test("manifest uses a bounded read and preserves legacy missing/malformed distinction", async () => {
  const result = await readMaterialArchiveManifest("/archive", { readBytes: async (name, max) => {
    assert.equal(name, "/archive/manifest.json"); assert.equal(max, 1024 * 1024); return Buffer.from('{"sourceId":"s"}');
  } });
  assert.equal(result.value.sourceId, "s");
  assert.equal((await readMaterialArchiveManifest("/archive", { readBytes: async () => Buffer.from("{") })).valid, false);
  assert.equal((await readMaterialArchiveManifest("/archive", { readBytes: async () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); } })).valid, false);
});
test("manifest I/O or size failures never silently downgrade to legacy empty metadata", async () => {
  for (const error of [new Error("too large"), Object.assign(new Error("denied"), { code: "EACCES" })]) {
    assert.equal((await readMaterialArchiveManifest("/archive", { readBytes: async () => { throw error; } })).code, "MATERIAL_ARCHIVE_MANIFEST_UNAVAILABLE");
  }
});
test("bounded file read rejects oversize before allocating/reading and closes the handle", async () => {
  let reads = 0, closes = 0;
  await assert.rejects(readArchiveBytes("/file", 2, { openFile: async () => ({
    stat: async () => ({ isFile: () => true, size: 3 }), read: async () => { reads++; }, close: async () => { closes++; }
  }) }), /超出预期/);
  assert.equal(reads, 0); assert.equal(closes, 1);
});
test("bounded file read detects growth and closes the handle", async () => {
  let closes = 0;
  await assert.rejects(readArchiveBytes("/file", 2, { openFile: async () => ({
    stat: async () => ({ isFile: () => true, size: 2 }), read: async buffer => { buffer.fill(1); return { bytesRead: buffer.length }; }, close: async () => { closes++; }
  }) }), /增长/);
  assert.equal(closes, 1);
});
