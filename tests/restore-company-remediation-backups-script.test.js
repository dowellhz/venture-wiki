"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("company remediation backup restore script parses unique ids and source", async () => {
  const { parseArgs } = await import("../scripts/restore-company-remediation-backups.mjs");
  const result = parseArgs([
    "--entry-id", "e1",
    "--entry-id", "e1",
    "--entry-id", "e2",
    "--source", "backup",
    "--expected-commit", "abc"
  ]);
  assert.deepEqual(result.entryIds, ["e1", "e2"]);
  assert.equal(result.source, "backup");
  assert.equal(result.expectedCommit, "abc");
});

test("company remediation backup restore script uses the ingest runtime dependency key", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("../scripts/restore-company-remediation-backups.mjs"), "utf8");
  assert.match(source, /readPositiveIntEnv:/);
  assert.doesNotMatch(source, /\n\s*readPositiveInt:/);
});

test("company remediation backup restore output omits the full response state", async () => {
  const {
    summarizeRestoreResult
  } = await import("../scripts/restore-company-remediation-backups.mjs");
  const compact = summarizeRestoreResult({
    ok: true,
    entryId: "e1",
    restoredVersionNo: 7,
    state: {
      entries: Array.from({ length: 1000 }, (_, index) => ({ id: `entry_${index}` }))
    }
  }, {
    entryId: "e1",
    backupVersionId: "v6",
    backupVersionNo: 6
  });

  assert.deepEqual(compact, {
    ok: true,
    entryId: "e1",
    backupVersionId: "v6",
    backupVersionNo: 6,
    restoredVersionNo: 7,
    error: ""
  });
  assert.equal(Object.prototype.hasOwnProperty.call(compact, "state"), false);
});
