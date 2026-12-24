"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createBackupRestorePointVerifier } = require("../ops/backup-restore-point-verifier.js");

test("backup restore verifier checks checksum before pg_restore", async () => {
  const calls = [];
  const verifier = createBackupRestorePointVerifier({
    projectDir: "/srv/wiki",
    runCommand: (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, stdout: "", stderr: "" };
    }
  });
  const result = await verifier.verifyRestorePoint(point());

  assert.equal(result.ok, true);
  assert.deepEqual(calls.map((call) => call.command), ["sha256sum", "pg_restore"]);
  assert.deepEqual(calls[1].args, ["--list", "/srv/wiki/backups/deploy/postgres.dump"]);
});

test("backup restore verifier fails closed before pg_restore on checksum errors", async () => {
  const calls = [];
  const verifier = createBackupRestorePointVerifier({
    runCommand: (command) => {
      calls.push(command);
      return { status: 1, stderr: "checksum mismatch" };
    }
  });
  const result = await verifier.verifyRestorePoint(point());

  assert.equal(result.ok, false);
  assert.match(result.error, /checksum mismatch/);
  assert.deepEqual(calls, ["sha256sum"]);
});

function point() {
  return {
    id: "postgres:1",
    postgres: { path: "/srv/wiki/backups/deploy/postgres.dump" },
    checksum: { path: "/srv/wiki/backups/deploy/postgres.dump.sha256" }
  };
}
