"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs
} = require("../scripts/correct-us-company-funding.js");

test("US company funding correction script defaults to dry-run", () => {
  const options = parseArgs(["--file", "magic.json"]);
  assert.equal(options.execute, false);
  assert.equal(options.file, "magic.json");
});

test("US company funding correction script guards execute mode with an exact commit", () => {
  assert.throws(
    () => parseArgs(["--file", "magic.json", "--execute"]),
    /exact --expected-commit/
  );
  const options = parseArgs([
    "--file", "magic.json",
    "--execute",
    "--expected-commit", "a".repeat(40)
  ]);
  assert.equal(options.execute, true);
});

test("US company funding correction script rejects unknown options", () => {
  assert.throws(() => parseArgs(["--wat"]), /Unknown option/);
});
