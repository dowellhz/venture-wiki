"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decideScanExecution } = require("../radar-company/financing-radar-scan-recovery-policy.js");
const at = "2026-09-28T00:00:00Z";
test("scan claims persist a bounded execution count and preserve the original time window", () => {
  let job = { status: "queued", version: 0, updatedAt: at, checkpoint: {} };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const next = decideScanExecution(job, at);
    assert.equal(next.allowed, true);
    assert.equal(next.execution.attempts, attempt);
    job = { ...job, status: "running", checkpoint: { scanExecution: next.execution } };
  }
  assert.equal(decideScanExecution(job, at).allowed, false);
  assert.equal(decideScanExecution(job, "2026-10-06T00:00:00Z").allowed, false);
});
test("legacy running scans retain one uncertain attempt and invalid history cannot reset", () => {
  assert.equal(decideScanExecution({ status: "running", updatedAt: at }, at).execution.attempts, 2);
  for (const previous of [{ version: 1, attempts: -1, startedAt: at }, { version: 1, attempts: "1", startedAt: at },
    { version: 1, attempts: 1, startedAt: "invalid" }, { version: 1, attempts: 0, startedAt: at, exhausted: true }, { version: 2, attempts: 0, startedAt: at }]) {
    assert.equal(decideScanExecution({ checkpoint: { scanExecution: previous } }, at).allowed, false);
  }
});
test("malformed retry checkpoints fail closed instead of receiving a new execution", () => {
  const execution = { version: 1, attempts: 1, startedAt: at };
  for (const retry of [null, { version: 2, nextAttemptAt: at, history: [] },
    { version: 1, nextAttemptAt: "invalid", history: [] },
    { version: 1, nextAttemptAt: at, history: "invalid" },
    { version: 1, nextAttemptAt: at, history: [{}, {}, {}] }]) {
    const checkpoint = { scanExecution: execution, scanRetry: retry };
    assert.equal(decideScanExecution({ status: "queued", checkpoint }, at).allowed, false);
  }
  assert.equal(decideScanExecution({ status: "queued", checkpoint: {
    scanExecution: execution, scanRetry: { version: 1, nextAttemptAt: at, history: [{}] }
  } }, at).allowed, true);
});
