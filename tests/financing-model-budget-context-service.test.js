"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingModelBudgetContextService } = require("../radar-company/financing-model-budget-context-service.js");

const payload = { channel: "融资雷达", radarTask: { version: 1, taskId: "task", candidateKey: "candidate", attemptId: "job" } };
const context = { jobId: "job", executionLease: { jobId: "job", leaseId: "lease" } };

test("budget context leaves non-radar workflows unchanged and rejects unsupported radar storage", async () => {
  const service = createFinancingModelBudgetContextService({});
  assert.equal((await service.prepare({ channel: "员工上传" }, context)).context, context);
  assert.equal((await service.prepare(payload, context)).code, "RADAR_MODEL_BUDGET_UNAVAILABLE");
});

test("budget context validates actual execution identity before opening an authoritative ledger", async () => {
  let calls = 0;
  const service = createFinancingModelBudgetContextService({ budgetSessions: { open: async input => {
    calls += 1;
    assert.deepEqual(input.identity, { taskId: "task", candidateKey: "candidate", jobId: "job", leaseId: "lease" });
    return { ok: true, budget: "shared-budget", outputTokenLimit: 100 };
  } } });
  for (const invalid of [{}, { ...context, jobId: "other" }, { ...context, executionLease: {} }]) {
    assert.equal((await service.prepare(payload, invalid)).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  }
  assert.equal(calls, 0);
  const result = await service.prepare(payload, context);
  assert.equal(result.context.modelCallBudget, "shared-budget");
  assert.equal(result.context.modelCallOutputTokenLimit, 100);
  assert.equal(context.modelCallBudget, undefined);
});

test("budget context propagates the claim-bound late artifact writer", async () => {
  const lateModelArtifactStore = { write: async () => ({ ok: true }) };
  const service = createFinancingModelBudgetContextService({ budgetSessions: { open: async () => ({
    ok: true, budget: "shared-budget", outputTokenLimit: 100, lateModelArtifactStore
  }) } });
  const result = await service.prepare(payload, context);
  assert.equal(result.context.lateModelArtifactStore, lateModelArtifactStore);
});

test("budget context preserves migration failure and draft pointer without invoking models", async () => {
  const blocked = { ok: false, code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retainedDraftId: "draft" };
  const service = createFinancingModelBudgetContextService({ budgetSessions: { open: async () => blocked } });
  assert.equal(await service.prepare(payload, context), blocked);
});
