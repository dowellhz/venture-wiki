"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseDisposableTarget } = require("../scripts/verification/radar-http-recovery-postgres.cjs");
test("HTTP recovery verifier requires an explicit local disposable socket and valid port", () => {
  assert.deepEqual(parseDisposableTarget(["/tmp", "55439"]), { host: "/tmp", port: 55439, database: "postgres" });
  for (const args of [[], ["/tmp"], ["production.example", "5432"], ["postgres://user:secret@host/db"],
    ["/tmp", "0"], ["/tmp", "65536"], ["/tmp", "54x"], ["/tmp", "55439", "production"]]) {
    assert.throws(() => parseDisposableTarget(args), /disposable/);
  }
});

const { parseWorkerTarget } = require("../scripts/verification/radar-http-repair-process.cjs");
test("repair subprocess restricts schema and fault stages to disposable verification targets", () => {
  const valid = ["/tmp", "55439", "radar_http_check_123", "job-1", "lease-1", "before-commit"];
  assert.equal(parseWorkerTarget(valid).target.port, 55439);
  for (const [index, value] of [[0, "production"], [1, "0"], [1, "65536"], [2, "public"],
    [2, "radar_http_check_1,public"], [3, ""], [4, ""], [5, "unknown"]]) {
    const args = [...valid]; args[index] = value;
    assert.throws(() => parseWorkerTarget(args), /disposable/);
  }
  assert.throws(() => parseWorkerTarget(valid.slice(0, 5)), /disposable/);
  for (const fault of ["", "after-commit"]) assert.equal(parseWorkerTarget([...valid.slice(0, 5), fault]).fault, fault);
});
