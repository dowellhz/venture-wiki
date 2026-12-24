"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTarget } = require("../scripts/verification/rag-recovery-process.cjs");

test("RAG fault verifier only permits disposable socket/schema and known barriers", () => {
  const base = ["/tmp", "55439", "rag_recovery_check_123", "after-embedding"];
  assert.equal(parseTarget(base).target.port, 55439);
  for (const fault of ["after-artifact", "after-embedding", "after-rerank", "after-section", ""]) assert.equal(parseTarget([...base.slice(0, 3), fault]).fault, fault);
  for (const args of [[], ["localhost", ...base.slice(1)], ["/tmp", "0", ...base.slice(2)],
    ["/tmp", "65536", ...base.slice(2)], ["/tmp", "5432", "public", ""], [...base.slice(0, 3), "unknown"], [...base, "extra"]]) {
    assert.throws(() => parseTarget(args), /disposable/);
  }
});
