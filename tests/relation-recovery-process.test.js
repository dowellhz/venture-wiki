"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTarget } = require("../scripts/verification/relation-recovery-process.cjs");

test("relation crash harness accepts only explicit disposable socket targets and known barriers", () => {
  const args = ["/tmp", "55439", "radar_fence_check_123", "radar", "before-candidates"];
  assert.deepEqual(parseTarget(args), { target: { host: "/tmp", port: 55439, database: "postgres" },
    schema: "radar_fence_check_123", mode: "radar", fault: "before-candidates" });
  for (const [index, value] of [[0, "production"], [0, "127.0.0.1"], [1, "0"], [1, "65536"], [1, "55439;"],
    [2, "public"], [2, "radar_fence_check_123;DROP"], [3, "unknown"], [4, "unknown"]]) {
    const invalid = [...args]; invalid[index] = value;
    assert.throws(() => parseTarget(invalid), /Invalid disposable/);
  }
  assert.throws(() => parseTarget(args.slice(1)), /Invalid disposable/);
  assert.equal(parseTarget(["/tmp", "55439", "radar_fence_check_123", "local", ""]).mode, "local");
});
