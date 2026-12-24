"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingModelBudgetIdentityService } = require("../radar-company/financing-model-budget-identity-service.js");
const { createFinancingModelBudgetContextService } = require("../radar-company/financing-model-budget-context-service.js");

test("legacy payload gets budget identity only from confirmed exact job binding", async () => {
  const execution = { jobId: "job", leaseId: "lease" };
  const candidate = { storageKey: "immutable-row", companyName: "Corrected", autoIngestAttempts: 2, autoIngestDraftId: "draft" };
  let bound = false;
  const identityResolver = createFinancingModelBudgetIdentityService({ store: {
    readRadarModelBudgetCandidate: async actual => { assert.deepEqual(actual, execution); return { ok: true, candidate }; },
    bindRadarModelBudgetIdentity: async (actual, snapshot, taskId) => {
      assert.deepEqual(actual, execution);
      assert.equal(snapshot, candidate);
      assert.match(taskId, /^financing-radar:v1:/);
      bound = true;
      return { ok: true, candidate: { ...candidate, autoIngestTaskId: taskId } };
    }
  } });
  const service = createFinancingModelBudgetContextService({ identityResolver, budgetSessions: {
    open: async ({ identity }) => {
      assert.equal(bound, true);
      assert.equal(identity.candidateKey, "immutable-row");
      return { ok: true, budget: "shared", outputTokenLimit: 100 };
    }
  } });
  const payload = { channel: "融资雷达" };
  const result = await service.prepare(payload, { jobId: "job", executionLease: execution });
  assert.equal(result.context.modelCallBudget, "shared");
  assert.equal(payload.radarTask, undefined);
  assert.equal(candidate.autoIngestAttempts, 2);
  assert.equal(candidate.autoIngestDraftId, "draft");
});

test("missing, ambiguous or changed binding cannot open a budget", async () => {
  for (const phase of ["read", "bind"]) {
    const rejected = { ok: false, code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" };
    const identityResolver = createFinancingModelBudgetIdentityService({ store: {
      readRadarModelBudgetCandidate: async () => phase === "read" ? rejected : { ok: true, candidate: { storageKey: "row" } },
      bindRadarModelBudgetIdentity: async () => rejected
    } });
    const context = createFinancingModelBudgetContextService({ identityResolver,
      budgetSessions: { open: async () => assert.fail("unconfirmed identity cannot open budget") } });
    assert.equal(await context.prepare({ channel: "融资雷达" }, { jobId: "job", executionLease: { jobId: "job", leaseId: "lease" } }), rejected);
  }
});

test("malformed explicit payload and incomplete execution are not silently backfilled", async () => {
  const service = createFinancingModelBudgetContextService({
    identityResolver: { resolve: async () => assert.fail("must not infer this identity") },
    budgetSessions: { open: async () => assert.fail("must not open budget") }
  });
  assert.equal((await service.prepare({ channel: "融资雷达", radarTask: {} },
    { jobId: "job", executionLease: { jobId: "job", leaseId: "lease" } })).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  assert.equal((await service.prepare({ channel: "融资雷达" }, { executionLease: { leaseId: "lease" } })).code,
    "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
});

test("pre-generation identity storage outage returns a budget wait instead of a content failure", async () => {
  const service = createFinancingModelBudgetContextService({
    identityResolver: { resolve: async () => { throw new Error("database unavailable"); } },
    budgetSessions: { open: async () => assert.fail("must not open budget") }
  });
  const result = await service.prepare({ channel: "融资雷达" },
    { jobId: "job", executionLease: { jobId: "job", leaseId: "lease" } });
  assert.equal(result.code, "RADAR_MODEL_BUDGET_UNAVAILABLE");
  assert.match(result.error, /database unavailable/);
});
