"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { parseArgs } = require("../scripts/backfill-us-company-investment-fields.js");

test("US investment field backfill script defaults to dry-run and parses execution options", () => {
  assert.deepEqual(parseArgs([]), { execute: false, limit: 0, expectedCommit: "" });
  assert.deepEqual(parseArgs([
    "--execute",
    "--limit",
    "12",
    "--expected-commit",
    "a".repeat(40)
  ]), {
    execute: true,
    limit: 12,
    expectedCommit: "a".repeat(40)
  });
  assert.deepEqual(parseArgs(["--execute", "--dry-run"]), {
    execute: false,
    limit: 0,
    expectedCommit: ""
  });
});
