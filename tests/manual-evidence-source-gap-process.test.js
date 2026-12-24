"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseSourceGapTarget } = require("../scripts/verification/manual-evidence-source-gap-process.cjs");
test("source publication crash verifier only accepts disposable socket targets and known barriers", () => {
  for (const fault of ["before-source-checkpoint", "before-source-ack", ""]) {
    assert.equal(parseSourceGapTarget(["/tmp", "55439", "rag_recovery_check_123", fault]).fault, fault);
  }
  for (const args of [["production", "55439", "rag_recovery_check_123", ""], ["/tmp", "55439", "public", ""],
    ["/tmp", "55439", "rag_recovery_check_123", "unknown"], ["/tmp", "55439", "rag_recovery_check_123", "", "extra"]]) {
    assert.throws(() => parseSourceGapTarget(args), /Invalid/);
  }
});
