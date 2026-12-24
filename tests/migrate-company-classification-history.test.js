"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs } = require("../scripts/migrate-company-classification-history.js");
test("classification migration CLI defaults to preview and requires a fingerprint plus exact commit for writes", () => {
  const args = ["--entry-id", "e", "--source-signature", "s"];
  assert.equal(parseArgs(args).execute, false);
  assert.throws(() => parseArgs([...args, "--execute"]), /fingerprint/);
  assert.throws(() => parseArgs([...args, "--unknown"]), /Unknown/);
  assert.equal(parseArgs([...args, "--execute", "--fingerprint", "f", "--expected-commit", "c"]).execute, true);
});
