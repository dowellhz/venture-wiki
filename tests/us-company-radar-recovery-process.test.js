"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseTarget
} = require("../scripts/verification/us-company-radar-recovery-process.cjs");

test("US radar recovery process accepts only isolated candidate and event targets", () => {
  assert.deepEqual(
    parseTarget(["/tmp", "55439", "rag_recovery_check_123", "candidate", "candidate-after-model-checkpoint"]),
    {
      target: { host: "/tmp", port: 55439, database: "postgres" },
      schema: "rag_recovery_check_123",
      mode: "candidate",
      fault: "candidate-after-model-checkpoint"
    }
  );
  assert.equal(parseTarget(["/tmp", "55439", "rag_recovery_check_123", "event", ""]).fault, "");
  for (const args of [
    ["localhost", "55439", "rag_recovery_check_123", "candidate", ""],
    ["/tmp", "0", "rag_recovery_check_123", "candidate", ""],
    ["/tmp", "55439", "public", "candidate", ""],
    ["/tmp", "55439", "rag_recovery_check_123", "unknown", ""],
    ["/tmp", "55439", "rag_recovery_check_123", "candidate", "event-after-model-checkpoint"],
    ["/tmp", "55439", "rag_recovery_check_123", "candidate"]
  ]) assert.throws(() => parseTarget(args), /Invalid disposable/);
});
