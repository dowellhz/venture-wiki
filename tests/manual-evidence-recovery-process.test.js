"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseEvidenceTarget } = require("../scripts/verification/manual-evidence-recovery-process.cjs");
test("manual evidence process verification accepts only disposable local targets and named barriers", () => {
  assert.equal(parseEvidenceTarget(["/tmp", "55439", "rag_recovery_check_123", "second-url"]).fault, "second-url");
  for (const args of [["production", "55439", "rag_recovery_check_123", ""],
    ["/tmp", "55439", "public", ""], ["/tmp", "55439", "rag_recovery_check_123", "unknown"]]) {
    assert.throws(() => parseEvidenceTarget(args), /Invalid/);
  }
});
