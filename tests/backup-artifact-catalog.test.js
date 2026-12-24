"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { catalogBackupArtifacts, parseBackupTimestamp } = require("../ops/backup-artifact-catalog.js");

test("backup artifact catalog groups a complete database restore point", () => {
  const catalog = catalogBackupArtifacts([
    artifact("postgres-20260731-120000.dump", 100),
    artifact("postgres-20260731-120000.dump.sha256", 10),
    artifact("state-20260731-120000.json", 20),
    artifact("files-20260730-120000.tar.gz", 30)
  ]);

  assert.equal(catalog.restorePoints.length, 1);
  assert.equal(catalog.restorePoints[0].complete, true);
  assert.equal(catalog.restorePoints[0].totalBytes, 130);
  assert.equal(catalog.fileSnapshots[0].totalBytes, 30);
  assert.equal(catalog.unknown.length, 0);
});

test("backup artifact catalog keeps incomplete symlink and unknown artifacts visible", () => {
  const catalog = catalogBackupArtifacts([
    artifact("postgres-20260731-120000.dump", 100),
    { ...artifact("files-20260731-120000.tar.gz", 20), isSymbolicLink: true },
    artifact("notes.txt", 1)
  ]);

  assert.equal(catalog.restorePoints[0].complete, false);
  assert.deepEqual(catalog.unknown.map((item) => item.reason), ["symbolic_link", "unknown_artifact"]);
});

test("backup timestamp parser rejects impossible dates", () => {
  assert.equal(Number.isFinite(parseBackupTimestamp("20260229-120000")), false);
  assert.equal(Number.isFinite(parseBackupTimestamp("20260731-120000")), true);
});

test("backup timestamp parser converts server-local names with an explicit UTC offset", () => {
  const timestampMs = parseBackupTimestamp("20260801-111454", { timestampUtcOffsetMinutes: 480 });

  assert.equal(timestampMs, Date.UTC(2026, 7, 1, 3, 14, 54));
});

function artifact(name, size) {
  return { name, path: `/srv/backups/deploy/${name}`, size, isFile: true, isSymbolicLink: false };
}
