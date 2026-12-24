"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getMaterialArchiveLimits, MATERIAL_ARCHIVE_DEFAULT_LIMITS } = require("../shared/runtime-config.js");
const { createMaterialArchive } = require("../ingest/material/material-archive.js");
test("archive limits have centralized defaults and validated env overrides", () => {
  assert.deepEqual(getMaterialArchiveLimits({}), MATERIAL_ARCHIVE_DEFAULT_LIMITS);
  assert.equal(getMaterialArchiveLimits({ MATERIAL_ARCHIVE_MAX_FILES: "10" }).files, 10);
  for (const value of ["0", "-1", "NaN", "1.5", "100001"]) assert.throws(() => getMaterialArchiveLimits({ MATERIAL_ARCHIVE_MAX_FILES: value }));
  assert.throws(() => getMaterialArchiveLimits({ MATERIAL_ARCHIVE_TOTAL_MAX_BYTES: "1" }));
  assert.throws(() => getMaterialArchiveLimits({ MATERIAL_ARCHIVE_MANIFEST_MAX_BYTES: String(129 * 1024 * 1024) }));
});
for (const patch of [{ fileBytes: 1 }, { totalBytes: 1, fileBytes: 1 }, { files: 1 }, { manifestBytes: 1 }]) {
  test(`archive rejects over-budget generation before publishing ${JSON.stringify(patch)}`, async () => {
    let published = 0;
    const source = { id: "s", assets: [{ old: true }] };
    const archive = createMaterialArchive({ rootDir: "/archive", limits: { ...MATERIAL_ARCHIVE_DEFAULT_LIMITS, ...patch },
      fileSystem: { mkdir: async () => {}, writeFile: async () => {}, rename: async () => { published++; }, rm: async () => {} } });
    await assert.rejects(archive.archiveMaterial({ source, material: { text: "body" }, companyName: "Acme", cleanedText: "" }), error => error.code === "MATERIAL_ARCHIVE_LIMIT_EXCEEDED");
    assert.equal(published, 0);
    assert.deepEqual(source, { id: "s", assets: [{ old: true }] });
  });
}
