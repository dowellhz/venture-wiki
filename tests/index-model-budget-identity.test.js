"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveIndexBudgetIdentity, initializeStandaloneIndexBudget } = require("../ingest/material/index-model-budget-identity.js");
const binding = { targetKind: "source", targetId: "source", target: { id: "source" }, sources: [] };
const execution = { jobId: "job", leaseId: "lease" };
test("standalone identity survives replacement jobs and differs by target kind", () => {
  const first = resolveIndexBudgetIdentity(binding, execution).identity;
  const second = resolveIndexBudgetIdentity(binding, { jobId: "replacement", leaseId: "new" }).identity;
  assert.equal(first.taskId, second.taskId);
  assert.notEqual(first.taskId, resolveIndexBudgetIdentity({ ...binding, targetKind: "entry" }, execution).identity.taskId);
});
test("missing radar binding cannot become a fresh standalone budget", () => {
  for (const qualityProfile of ["financing_radar", "us_company_radar"]) {
    assert.equal(resolveIndexBudgetIdentity({ ...binding, target: { ...binding.target, qualityProfile } }, execution).ok, false);
  }
  const resolved = resolveIndexBudgetIdentity({ ...binding, candidate: { candidate_key: "candidate", data: { autoIngestTaskId: "original" } } }, execution);
  assert.equal(resolved.identity.taskId, "original");
  assert.equal(resolved.identity.ownerKind, "radar");
});
test("standalone initialization preserves unknown history and one bounded grant", () => {
  const { identity } = resolveIndexBudgetIdentity(binding, execution);
  const result = initializeStandaloneIndexBudget({ identity, binding, nowMs: 1000,
    policy: { maxCalls: 2, maxTokens: 100, maxDurationMs: 1000, outputTokenLimit: 50 } });
  assert.equal(result.ok, true);
  assert.equal(result.checkpoint.migration.history.usageUnknown, true);
  assert.equal(result.checkpoint.migrationReserve.calls, 2);
  assert.equal(result.checkpoint.migration.recoveryGrant.maxCalls, 2);
  assert.equal(result.checkpoint.migration.history.targetId, "source");
});
