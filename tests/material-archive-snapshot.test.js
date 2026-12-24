"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readMaterialArchiveSnapshot } = require("../ingest/material/material-archive-snapshot.js");
const { describeArchiveBytes } = require("../ingest/material/material-archive-integrity.js");
function fixture() {
  const bodies = { "uploaded.md": "original", "cleaned.md": "cleaned", "public-pages/page-01.json": '{"title":"Page"}', "public-pages/page-01.md": "evidence", "assets/a.bin": Buffer.from([0, 1]) };
  const files = Object.fromEntries(Object.entries(bodies).map(([name, bytes]) => [name, describeArchiveBytes(bytes)]));
  let reads = 0;
  return { bodies, files, count: () => reads, input: { archivePath: "/archive", manifest: { publicPageCount: 1, integrity: { algorithm: "sha256", files } }, readBytes: async (name, maxBytes) => {
    reads++; const bytes = Buffer.from(bodies[name.slice("/archive/".length)]); assert(bytes.length <= maxBytes); return bytes;
  } } };
}
test("archive snapshot retains verified text without reading changed disk again", async () => {
  const f = fixture(), result = await readMaterialArchiveSnapshot(f.input);
  assert.equal(result.ok, true);
  f.bodies["uploaded.md"] = "modified";
  assert.equal(result.snapshot.readText("uploaded.md"), "original");
  assert.deepEqual(result.snapshot.pageNames, ["page-01.json"]);
  assert.equal(result.snapshot.readText("assets/a.bin"), "");
  assert.equal(f.count(), 5);
});
for (const name of ["uploaded.md", "assets/a.bin"]) test(`archive snapshot rejects changed ${name}`, async () => {
  const f = fixture(); f.bodies[name] = name.startsWith("assets") ? Buffer.from([0, 2]) : "tampered";
  assert.equal((await readMaterialArchiveSnapshot(f.input)).code, "MATERIAL_ARCHIVE_INTEGRITY_FAILED");
});
test("archive snapshot validates paths, completeness and resource budget before I/O", async () => {
  for (const mutate of [f => { f.files["../secret"] = describeArchiveBytes("x"); }, f => { delete f.files["cleaned.md"]; }, f => { f.input.limits = { files: 4, fileBytes: 100, totalBytes: 100 }; }, f => { f.input.limits = { files: 10, fileBytes: 100, totalBytes: 1 }; }]) {
    const f = fixture(); mutate(f);
    assert.equal((await readMaterialArchiveSnapshot(f.input)).ok, false);
    assert.equal(f.count(), 0);
  }
});
