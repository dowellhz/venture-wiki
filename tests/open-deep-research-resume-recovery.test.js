"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RECOVERY_EXHAUSTED_CODE,
  decideMissingStateRecovery
} = require("../ai/open-deep-research/resume-recovery-policy.js");

test("missing ODR state allows one recorded fresh-run recovery", () => {
  const error = Object.assign(new Error("HTTP 404"), { status: 404 });
  const result = decideMissingStateRecovery({
    error,
    resume: {
      threadId: "thread_old",
      runId: "run_old",
      recoveryCount: 0
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.recoveryCount, 1);
  assert.equal(result.recoveryReason, "remote_checkpoint_missing");
  assert.equal(result.previousThreadId, "thread_old");
  assert.equal(result.previousRunId, "run_old");
});

test("missing ODR state fails closed after the recovery limit", () => {
  const error = Object.assign(new Error("HTTP 404"), { status: 404 });
  const result = decideMissingStateRecovery({
    error,
    resume: {
      threadId: "thread_old",
      runId: "run_old",
      recoveryCount: 1
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.matched, true);
  assert.equal(result.code, RECOVERY_EXHAUSTED_CODE);
  assert.equal(result.recoveryCount, 1);
  assert.match(result.error, /已达上限 1/);
});

test("non-404 ODR failures never create a missing-state recovery", () => {
  const error = Object.assign(new Error("HTTP 503"), { status: 503 });
  const result = decideMissingStateRecovery({
    error,
    resume: { threadId: "thread_old", recoveryCount: 0 }
  });

  assert.equal(result.ok, false);
  assert.equal(result.matched, false);
  assert.notEqual(result.code, RECOVERY_EXHAUSTED_CODE);
});
