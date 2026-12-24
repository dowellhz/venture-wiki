"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingClassificationBudgetContextService } = require("../radar-company/financing-classification-budget-context-service.js");
const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");

test("classification worker opens the original business budget using authoritative binding before model execution", async () => {
  const events = [];
  const budget = {};
  const job = { id: "job", payload: { entryId: "entry", radarTask: { taskId: "forged" } } };
  const context = { executionLease: { jobId: "job", leaseId: "lease" }, checkpoint() {}, signal: new AbortController().signal };
  const service = createFinancingClassificationBudgetContextService({
    store: { readRadarClassificationBudgetBinding: async execution => {
      events.push("binding");
      assert.deepEqual(execution, { jobId: "job", leaseId: "lease", entryId: "entry" });
      return { ok: true, candidate: { storageKey: "candidate", autoIngestTaskId: "original" } };
    } }, budgetSessions: { open: async ({ identity }) => {
      events.push("budget");
      assert.deepEqual(identity, { kind: "classification-job", ...context.executionLease,
        entryId: "entry", candidateKey: "candidate", taskId: "original" });
      return { ok: true, budget, outputTokenLimit: 128 };
    } }
  });
  const worker = createCompanyDirectoryClassificationJobService({
    readEntry: async () => ({ id: "entry", type: "公司", title: "Acme" }), readTaxonomy: async () => [],
    prepareBudget: service.prepare, classifyCompanyDirectory: async (_entry, _taxonomy, received) => {
      events.push("model");
      assert.equal(received.modelCallBudget, budget);
      assert.equal(received.modelCallOutputTokenLimit, 128);
      assert.equal(received.checkpoint, context.checkpoint);
      assert.equal(received.signal, context.signal);
      return { categories: ["category"] };
    }, persistClassification: async payload => { assert.equal(payload.executionLease, context.executionLease); return { ok: true }; }
  });
  assert.equal((await worker.runJob({ job, context })).ok, true);
  assert.deepEqual(events, ["binding", "budget", "model"]);
});

test("classification refuses missing ownership, radar provenance without a candidate, and budget failure", async () => {
  const job = { id: "job", payload: { entryId: "entry" } };
  const context = { executionLease: { jobId: "job", leaseId: "lease" } };
  const sessions = { open: async () => ({ ok: false, code: "MODEL_BUDGET_EXHAUSTED", error: "exhausted" }) };
  for (const binding of [ { ok: false, error: "conflict" },
    { ok: true, candidate: null, entry: { qualityProfile: "financing_radar" } },
    { ok: true, candidate: null, entry: {}, sources: [{ origin: "financing_radar" }] },
    { ok: true, candidate: { storageKey: "candidate", autoIngestTaskId: "task" } } ]) {
    const prepared = createFinancingClassificationBudgetContextService({
      store: { readRadarClassificationBudgetBinding: async () => binding }, budgetSessions: sessions });
    const worker = createCompanyDirectoryClassificationJobService({
      readEntry: async () => ({ id: "entry", type: "公司" }), readTaxonomy: async () => [], prepareBudget: prepared.prepare,
      classifyCompanyDirectory: async () => assert.fail("must not execute without confirmed budget") });
    assert.equal((await worker.runJob({ job, context })).ok, false);
  }
  const ordinary = createFinancingClassificationBudgetContextService({
    store: { readRadarClassificationBudgetBinding: async () => ({ ok: true, entry: {}, candidate: null, sources: [] }) },
    budgetSessions: { open: async () => assert.fail("must not manufacture a radar budget") } });
  assert.equal((await ordinary.prepare(job, context)).context, context);
  assert.equal((await ordinary.prepare(job, { executionLease: { jobId: "other", leaseId: "lease" } })).ok, false);
});
