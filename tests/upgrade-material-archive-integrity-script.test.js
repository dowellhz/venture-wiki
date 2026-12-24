"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("material archive integrity upgrade command defaults to dry-run and bounds batches", async () => {
  const { parseArgs } = await import("../scripts/upgrade-material-archive-integrity.mjs");
  assert.deepEqual(parseArgs([]), { execute: false, expectedCommit: "", afterId: "", limit: 100,
    maxBytes: 256 * 1024 * 1024, maxDurationMs: 5 * 60 * 1000 });
  assert.deepEqual(parseArgs(["--dry-run", "--after-id", "s1", "--limit", "20"]), {
    execute: false, expectedCommit: "", afterId: "s1", limit: 20,
    maxBytes: 256 * 1024 * 1024, maxDurationMs: 5 * 60 * 1000
  });
  assert.throws(() => parseArgs(["--execute"]), /expected-commit/);
  assert.throws(() => parseArgs(["--limit", "201"]), /1 to 200/);
  assert.throws(() => parseArgs(["--max-bytes-mib", "1025"]), /1 GiB/);
  assert.throws(() => parseArgs(["--max-duration-seconds", "3601"]), /3600/);
});

test("material archive integrity execute verifies the exact deployment before reading data", async () => {
  const { run } = await import("../scripts/upgrade-material-archive-integrity.mjs");
  let reads = 0;
  const store = { isEnabled: () => true, ensureSchema: async () => { reads++; } };
  await assert.rejects(run({ execute: true, expectedCommit: "a".repeat(40), afterId: "", limit: 1,
    maxBytes: 1, maxDurationMs: 1000 }, {
    store, verifyDeploymentWriteTarget: () => ({ ok: false, error: "deployment mismatch" })
  }), /deployment mismatch/);
  assert.equal(reads, 0);
});
