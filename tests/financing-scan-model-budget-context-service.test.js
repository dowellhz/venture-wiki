"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingScanModelBudgetContextService } = require("../radar-company/financing-scan-model-budget-context-service.js");

test("scan budget context uses job identity and active lease rather than candidate binding", async () => {
  const budget = {};
  const lateModelArtifactStore = { write: async () => ({ ok: true }) };
  const service = createFinancingScanModelBudgetContextService({ budgetSessions: { open: async ({ identity }) => {
    assert.deepEqual(identity, { kind: "scan-job", taskId: "financing-radar-scan:v1:scan", jobId: "scan", leaseId: "lease" });
    return { ok: true, budget, lateModelArtifactStore, outputTokenLimit: 1000 };
  } } });
  const result = await service.prepare({ id: "scan", leaseId: "lease" });
  assert.equal(result.context.radarBusinessTaskId, "financing-radar-scan:v1:scan");
  assert.equal(result.context.modelCallBudget, budget);
  assert.equal(result.context.lateModelArtifactStore, lateModelArtifactStore);
  assert.equal(result.context.modelCallOutputTokenLimit, 1000);
});

test("scan budgets fail closed for unavailable storage, incomplete leases and corrupt limits", async () => {
  assert.equal((await createFinancingScanModelBudgetContextService({}).prepare({ id: "scan" })).ok, false);
  for (const open of [async () => { throw new Error("database unavailable"); }, async () => null,
    async () => ({ ok: false, code: "JOB_EXECUTION_LEASE_LOST" }), async () => ({ ok: true, outputTokenLimit: 0 })]) {
    const service = createFinancingScanModelBudgetContextService({ budgetSessions: { open } });
    assert.equal((await service.prepare({ id: "scan", leaseId: "lease" })).ok, false);
  }
});
