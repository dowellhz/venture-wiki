"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTarget } = require("../scripts/verification/ceo-recovery-process.cjs");

test("CEO recovery crash harness accepts only disposable targets and known barriers", () => {
  const args = ["/tmp", "55439", "rag_recovery_check_123", "after-model-checkpoint"];
  assert.deepEqual(parseTarget(args), {
    target: { host: "/tmp", port: 55439, database: "postgres" },
    schema: "rag_recovery_check_123",
    fault: "after-model-checkpoint"
  });
  for (const [index, value] of [[0, "127.0.0.1"], [1, "0"], [1, "65536"], [2, "public"], [3, "unknown"]]) {
    const invalid = [...args];
    invalid[index] = value;
    assert.throws(() => parseTarget(invalid), /Invalid disposable/);
  }
  assert.equal(parseTarget(["/tmp", "55439", "rag_recovery_check_123", ""]).fault, "");
});
