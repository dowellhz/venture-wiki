"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FAULT,
  parseTarget
} = require("../scripts/verification/person-duplicate-judge-recovery-process.cjs");

test("person duplicate process verifier accepts only a disposable isolated target", () => {
  assert.equal(parseTarget(["/tmp", "55441", "rag_recovery_check_123", FAULT]).fault, FAULT);
  for (const input of [
    ["localhost", "55441", "rag_recovery_check_123", FAULT],
    ["/tmp", "55441", "public", FAULT],
    ["/tmp", "bad", "rag_recovery_check_123", FAULT],
    ["/tmp", "55441", "rag_recovery_check_123", "unknown"]
  ]) assert.throws(() => parseTarget(input), /Invalid disposable/);
});
