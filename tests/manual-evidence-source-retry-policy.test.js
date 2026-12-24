"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { reserveSourceRecoveryAttempt: reserve, finishSourceRecoveryAttempt: finish,
  grantSourceRecoveryAttempt: grant } = require("../radar-company/manual-evidence-source-retry-policy.js");
test("source recovery reserves before work and keeps crashed attempts charged", () => {
  let state = reserve(null, 1000).state;
  assert.equal(state.attempts, 1); assert.equal(reserve(state, 1001, 2000).claimed, false);
  state = reserve(state, 2001, 2000).state; assert.equal(state.attempts, 2);
  state = reserve(state, 3001, 3000).state; assert.equal(state.attempts, 3);
  assert.equal(reserve(state, 4001, 4000).blocked, true);
});
test("failure backoff and lease deferral persist without resetting attempts", () => {
  const claimed = reserve(null, 1000).state;
  const failed = finish(claimed, 1000, { status: "failed", error: "offline" }).state;
  assert.equal(failed.nextAttemptAt, 61000); assert.equal(reserve(failed, 60999).claimed, false);
  const next = reserve(failed, 61000).state;
  const waiting = finish(next, 61000, { status: "deferred", nextAttemptAt: 900000 }).state;
  assert.equal(waiting.nextAttemptAt, 900000); assert.equal(waiting.attempts, 2);
  const completed = finish(reserve(waiting, 900000).state, 900001, { status: "completed" }).state;
  assert.equal(completed.attempts, 3); assert.equal(reserve(completed, 1000000).completed, true);
});
test("exhaustion retains reason and malformed usage cannot grant a new allowance", () => {
  const exhausted = finish({ version: 1, attempts: 3, status: "running", nextAttemptAt: 0 }, 1000, { status: "failed", error: "missing body" }).state;
  assert.equal(exhausted.status, "blocked"); assert.equal(exhausted.lastError, "missing body");
  for (const state of [{}, { version: 1, attempts: -1, nextAttemptAt: 0, status: "waiting" }, { version: 1, attempts: 0, nextAttemptAt: -1, status: "waiting" }]) assert.equal(reserve(state, 1000).ok, false);
});
test("manual review grants bounded extra attempts without resetting accumulated use", () => {
  let state = finish({ version: 1, attempts: 3, status: "running", nextAttemptAt: 0 }, 1000,
    { status: "failed", error: "disk offline" }).state;
  state = grant(state, 2000, { actor: "admin", evidence: "磁盘已经修复" }).state;
  assert.equal(state.attempts, 3); assert.equal(state.manualGrants, 1); assert.equal(state.status, "waiting");
  state = reserve(state, 2000).state;
  assert.equal(state.attempts, 4);
  state = finish(state, 2001, { status: "failed", error: "permission" }).state;
  assert.equal(state.status, "blocked");
  state = grant(state, 3000, { actor: "admin", evidence: "权限已经修复" }).state;
  assert.equal(state.manualGrants, 2); assert.equal(reserve(state, 3000).state.attempts, 5);
  const exhausted = finish(reserve(state, 3000).state, 3001, { status: "failed" }).state;
  assert.equal(exhausted.status, "blocked");
  assert.equal(grant(exhausted, 4000, { actor: "admin", evidence: "再次重试" }).code, "RADAR_SOURCE_RETRY_GRANT_INVALID");
});
