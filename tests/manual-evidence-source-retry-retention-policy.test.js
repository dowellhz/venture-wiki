"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { retireSourceRecoveryRetryState } = require("../radar-company/manual-evidence-source-retry-retention-policy.js");

const intentId = "a".repeat(64);

test("completed source retry ledger retires to a quota-preserving tombstone", () => {
  const result = retireSourceRecoveryRetryState({ version: 1, status: "completed", intentId, phase: "reconcile",
    attempts: 4, manualGrants: 1, nextAttemptAt: 0, updatedAt: 10,
    lastGrant: { actor: "admin", evidence: "reviewed", at: 9 }, lastError: "", largeHistory: "x".repeat(1000) }, 20);
  assert.equal(result.ok, true); assert.equal(result.retired, true);
  assert.deepEqual(result.state, { version: 1, retired: true, status: "completed", intentId, phase: "reconcile",
    attempts: 4, manualGrants: 1, nextAttemptAt: 0,
    lastGrant: { actor: "admin", evidence: "reviewed", at: 9 }, retiredAt: 20 });
});

test("active, blocked and malformed source retry ledgers cannot retire", () => {
  for (const state of [
    { version: 1, status: "waiting", intentId, phase: "reconcile", attempts: 1, nextAttemptAt: 0 },
    { version: 1, status: "blocked", intentId, phase: "reconcile", attempts: 3, nextAttemptAt: 0 },
    { version: 1, status: "completed", intentId: "bad", phase: "reconcile", attempts: 1, nextAttemptAt: 0 }
  ]) assert.equal(retireSourceRecoveryRetryState(state, 20).ok, false);
});
