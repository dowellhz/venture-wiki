"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateModelBudgetWrite } = require("../ai/model-budget-write-contract.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const identity = { taskId: "task", attemptId: "attempt" };
function ledger() {
  return { version: 1, taskId: "task", startedAt: 1,
    limits: { maxCalls: 5, maxTokens: 1000, maxDurationMs: 60000 }, requestOutputTokenLimit: 100,
    calls: [{ id: "call", attemptId: "attempt", operation: "embedding", model: "model", requestRevision: "v1",
      reservedTokens: 100, status: "reserved", startedAt: 2 }],
    operationBudgets: { embedding: { maxCalls: 3, historicalCalls: 1 } } };
}
for (const [name, change] of [
  ["removed call", value => { value.calls = []; }],
  ["rewritten reservation", value => { value.calls[0].reservedTokens = 1; }],
  ["replaced request", value => { value.calls[0].requestRevision = "v2"; }],
  ["policy increase", value => { value.limits.maxCalls++; }],
  ["new time window", value => { value.startedAt++; }],
  ["removed operation history", value => { delete value.operationBudgets; }],
  ["lower historical use", value => { value.operationBudgets.embedding.historicalCalls = 0; }],
  ["higher operation limit", value => { value.operationBudgets.embedding.maxCalls = 4; }],
  ["pre-settled new call", value => { value.calls.push({ ...value.calls[0], id: "new", status: "succeeded", actualTokens: 0 }); }]
]) test(`budget writes reject ${name}`, () => {
  const before = ledger(), next = structuredClone(before); change(next);
  assert.equal(validateModelBudgetWrite(before, next, identity).ok, false);
});
test("a different attempt cannot settle a previous reservation", () => {
  const before = ledger(), next = structuredClone(before);
  Object.assign(next.calls[0], { status: "succeeded", actualTokens: 1, completedAt: 3 });
  assert.equal(validateModelBudgetWrite(before, next, { ...identity, attemptId: "other" }).ok, false);
  assert.equal(validateModelBudgetWrite(before, next, identity).ok, true);
  const modified = structuredClone(next); modified.calls[0].actualTokens = 0;
  assert.equal(validateModelBudgetWrite(next, modified, identity).ok, false);
});
test("actual budget service reservations and settlements satisfy the write contract", async () => {
  let current = ledger();
  const budget = createModelCallBudgetService({ ...identity, checkpoint: current, policy: current.limits,
    now: () => 10, createId: () => "new-call", saveCheckpoint: async next => {
      const valid = validateModelBudgetWrite(current, next, identity);
      assert.equal(valid.ok, true, valid.error);
      current = next;
      return { ok: true };
    } });
  const reserved = await budget.reserve({ operation: "embedding", model: "model", requestRevision: "v2", maxTokens: 50 });
  assert.equal(reserved.ok, true);
  assert.equal((await budget.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 10 })).ok, true);
});

for (const [name, patch] of [["tokens", { reservedTokens: 1000 }], ["time", { startedAt: 60001 }]]) {
  test(`new reservations cannot exceed original ${name} budget`, () => {
    const before = ledger(), next = structuredClone(before);
    next.calls.push({ ...next.calls[0], id: "new", ...patch });
    assert.equal(validateModelBudgetWrite(before, next, identity).ok, false);
  });
}
