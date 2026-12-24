"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseIndexTarget } = require("../scripts/verification/index-recovery-process.cjs");
test("index recovery only accepts disposable targets and declared barriers", () => {
  for (const phase of ["after-distillation", "after-embedding", "after-index", ""]) {
    assert.equal(parseIndexTarget(["/tmp", "55439", "rag_recovery_check_123", phase]).fault, phase);
  }
  assert.throws(() => parseIndexTarget(["production", "5432", "public", ""]));
  assert.throws(() => parseIndexTarget(["/tmp", "55439", "public", ""]));
  assert.throws(() => parseIndexTarget(["/tmp", "55439", "rag_recovery_check_123", "unknown"]));
});
