"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FAULT,
  parseTarget
} = require("../scripts/verification/research-planning-recovery-process.cjs");

test("research planning recovery accepts only a disposable Postgres target", () => {
  assert.deepEqual(parseTarget(["/tmp", "55439", "rag_recovery_check_123", FAULT]), {
    target: { host: "/tmp", port: 55439, database: "postgres" },
    schema: "rag_recovery_check_123",
    fault: FAULT
  });
  for (const args of [
    ["localhost", "55439", "rag_recovery_check_123", FAULT],
    ["/tmp", "0", "rag_recovery_check_123", FAULT],
    ["/tmp", "55439", "public", FAULT],
    ["/tmp", "55439", "rag_recovery_check_123", "unknown"],
    ["/tmp", "55439", "rag_recovery_check_123"]
  ]) assert.throws(() => parseTarget(args), /Invalid disposable/);
});
