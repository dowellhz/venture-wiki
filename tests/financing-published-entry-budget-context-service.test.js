"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingPublishedEntryBudgetContextService } = require("../radar-company/financing-published-entry-budget-context-service.js");

for (const kind of ["fact-audit-job", "remediation-job", "relation-projection", "ceo-recovery-job", "person-enrichment-job"]) test(`${kind} binds the original candidate budget and cannot override its execution kind`, async () => {
  const context = { executionLease: { jobId: "j", leaseId: "l", kind: "classification-job" }, checkpoint() {} };
  const budget = {};
  const lateModelArtifactStore = { write: async () => ({ ok: true }) };
  const service = createFinancingPublishedEntryBudgetContextService({ kind,
    readBinding: async input => { assert.equal(input.entryId, "e"); return { ok: true, candidate: { storageKey: "c", autoIngestTaskId: "original" } }; },
    budgetSessions: { open: async ({ identity }) => {
      assert.equal(identity.kind, kind); assert.equal(identity.taskId, "original");
      return { ok: true, budget, lateModelArtifactStore, outputTokenLimit: 128 };
    } } });
  const result = await service.prepare({ id: "j", payload: { entryId: "e", taskId: "forged" } }, context);
  assert.equal(result.context.modelCallBudget, budget);
  assert.equal(result.context.checkpoint, context.checkpoint);
  assert.equal(result.context.radarBusinessTaskId, "original");
  assert.equal(result.context.lateModelArtifactStore, lateModelArtifactStore);
  if (kind === "relation-projection") assert.deepEqual(result.context.modelCallOperationBudgets,
    { content_relation_extraction: { maxCalls: 3, priorCalls: 0 } });
});

for (const kind of ["fact-audit-job", "remediation-job", "ceo-recovery-job"]) test(`${kind} refuses unbound provenance and missing capabilities without opening any new budget`, async () => {
  const job = { id: "j", payload: { entryId: "e" } };
  const context = { executionLease: { jobId: "j", leaseId: "l" } };
  for (const readBinding of [undefined, async () => undefined, async () => ({ ok: false, error: "lease lost" }),
    async () => ({ ok: true, entry: {}, sources: [], candidate: null })]) {
    const service = createFinancingPublishedEntryBudgetContextService({ kind, readBinding,
      budgetSessions: { open: async () => assert.fail("must not open a budget") } });
    assert.equal((await service.prepare(job, context)).ok, false);
  }
});

test("person enrichment allows verified ordinary entries but refuses unbound radar provenance", async () => {
  const job = { id: "person-job", payload: { entryId: "company" } };
  const context = { executionLease: { jobId: job.id, leaseId: "owner" } };
  for (const qualityProfile of ["", "financing_radar"]) {
    const service = createFinancingPublishedEntryBudgetContextService({ kind: "person-enrichment-job",
      readBinding: async () => ({ ok: true, entry: { type: "公司", qualityProfile }, sources: [], candidate: null }),
      budgetSessions: { open: async () => assert.fail("cannot create a new ledger") } });
    assert.equal((await service.prepare(job, context)).ok, qualityProfile === "");
  }
});

test("relation model budget allows verified ordinary entries but refuses unbound radar provenance", async () => {
  const job = { id: "relation", payload: { entryId: "entry" } };
  const context = { executionLease: { jobId: job.id, leaseId: "owner" } };
  for (const qualityProfile of ["", "financing_radar"]) {
    const service = createFinancingPublishedEntryBudgetContextService({ kind: "relation-projection",
      readBinding: async () => ({ ok: true, entry: { type: "公司", qualityProfile }, sources: [], candidate: null }),
      budgetSessions: { open: async () => assert.fail("cannot create a new ledger") } });
    assert.equal((await service.prepare(job, context)).ok, qualityProfile === "");
  }
});
