"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("company remediation script defaults to dry-run and parses bounded canary scope", async () => {
  const { parseArgs, validateOptions } = await import("../scripts/remediate-company-entries.mjs");
  const result = parseArgs([
    "--execute",
    "--entry-id", "e1",
    "--entry-id", "e1",
    "--entry-id", "e2",
    "--target-section", "产品与服务",
    "--max-attempts", "9",
    "--expected-commit", "a".repeat(40)
  ]);
  assert.deepEqual(result.entryIds, ["e1", "e2"]);
  assert.deepEqual(result.targetSections, ["产品与服务"]);
  assert.equal(result.execute, true);
  assert.equal(result.maxAttempts, 2);
  assert.equal(result.expectedCommit, "a".repeat(40));
  assert.doesNotThrow(() => validateOptions(result));
  assert.equal(parseArgs(["--entry-id", "e1"]).execute, false);
});

test("company remediation script rejects broad or implicit execute scope", async () => {
  const { parseArgs, validateOptions } = await import("../scripts/remediate-company-entries.mjs");

  assert.throws(
    () => validateOptions(parseArgs(["--execute", "--entry-id", "e1"])),
    /target-section/
  );
  assert.throws(
    () => validateOptions(parseArgs([
      "--entry-id", "e1",
      "--entry-id", "e2",
      "--entry-id", "e3",
      "--entry-id", "e4"
    ])),
    /at most 3/
  );
  assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
});
