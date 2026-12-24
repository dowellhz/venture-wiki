"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTarget } = require("../scripts/verification/publication-recovery-process.cjs");
test("publication crash harness accepts only explicit disposable targets and known barriers", () => {
  const args = ["/tmp", "55439", "radar_fence_check_123", "after-checkpoint"];
  assert.equal(parseTarget(args).target.port, 55439);
  for (const [index, value] of [[0, "production"], [0, "127.0.0.1"], [1, "0"], [1, "65536"], [1, "55439;"],
    [2, "public"], [2, "radar_fence_check_123;DROP"], [3, "unknown"]]) {
    const invalid = [...args]; invalid[index] = value; assert.throws(() => parseTarget(invalid), /Invalid disposable/);
  }
  assert.throws(() => parseTarget(args.slice(1)), /Invalid disposable/);
  for (const fault of ["after-identity", "after-model", "after-initial", "after-search", "after-target", "after-commit"]) {
    assert.equal(parseTarget([...args.slice(0, 3), fault]).fault, fault);
  }
  assert.equal(parseTarget([...args.slice(0, 3), ""]).fault, "");
});
