"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createIndexModelBudgetContextService } = require("../ingest/material/index-model-budget-context-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");

function fixture(ownerKind = "standalone") {
  let revision = 0, mode = "ok";
  let checkpoint = { version: 1, taskId: "original-task", startedAt: Date.now(), calls: [],
    limits: { maxCalls: 1, maxTokens: 100, maxDurationMs: 60000 }, requestOutputTokenLimit: 50 };
  const repository = {
    openIndexModelBudget: async execution => ({ ok: true, revision, checkpoint: structuredClone(checkpoint),
      identity: { ...execution, taskId: "original-task", ownerKind } }),
    writeIndexModelBudget: async (identity, next, options) => {
      assert.equal(identity.taskId, "original-task");
      assert.equal(options.expectedRevision, revision);
      if (mode === "throw") throw new Error("response lost");
      if (mode === "conflict") return { ok: false, conflict: true };
      checkpoint = structuredClone(next);
      return { ok: true, revision: ++revision };
    }
  };
  return { repository, mode: value => { mode = value; },
    service: () => createIndexModelBudgetContextService({ repository, createBudgetService: createModelCallBudgetService }) };
}
const job = { id: "index-job", type: "material-vector-index" };
const context = leaseId => ({ executionLease: { leaseId }, modelArtifactStore: { unrelated: true } });
const request = { operation: "embedding", model: "model", requestRevision: "revision", maxTokens: 50 };

for (const ownerKind of ["radar", "standalone"]) {
  test(`${ownerKind} index budget survives service recreation without resetting usage`, async () => {
    const f = fixture(ownerKind);
    const first = await f.service().prepare(job, context("lease-1"));
    assert.equal(first.ok, true);
    assert.equal(first.context.radarBusinessTaskId, "original-task");
    assert.equal(first.context.modelArtifactStore, undefined);
    assert.equal((await first.context.modelCallBudget.reserve(request)).ok, true);
    const second = await f.service().prepare(job, context("lease-2"));
    assert.equal((await second.context.modelCallBudget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  });
}
for (const failure of ["conflict", "throw"]) {
  test(`index budget ${failure} aborts execution and prevents later calls`, async () => {
    const f = fixture();
    const prepared = await f.service().prepare(job, context("lease"));
    f.mode(failure);
    assert.equal((await prepared.context.modelCallBudget.reserve(request)).ok, false);
    assert.equal(prepared.context.signal.aborted, true);
    assert.equal((await prepared.context.modelCallBudget.reserve(request)).ok, false);
  });
}
test("missing ownership, history, or lease cannot use caller supplied budgets", async () => {
  const f = fixture();
  assert.equal((await f.service().prepare(job, { modelCallBudget: {} })).ok, false);
  f.repository.openIndexModelBudget = async () => ({ ok: false, code: "HISTORY_UNKNOWN" });
  assert.equal((await f.service().prepare(job, context("lease"))).code, "HISTORY_UNKNOWN");
  f.repository.openIndexModelBudget = async execution => ({ ok: true, revision: 0,
    identity: { ...execution, taskId: "original-task", ownerKind: "standalone" }, checkpoint: null });
  assert.equal((await f.service().prepare(job, context("lease"))).ok, false);
});
test("parent cancellation prevents budget preparation", async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  f.repository.openIndexModelBudget = () => assert.fail("cancelled work must not open a ledger");
  await assert.rejects(f.service().prepare(job, { ...context("lease"), signal: controller.signal }), /cancelled/);
});

test("index budget abort carries the storage cause and suppresses later reservations", async () => {
  const f = fixture("radar");
  let writes = 0;
  f.repository.writeIndexModelBudget = async () => {
    writes++;
    return { ok: false, code: "INDEX_MODEL_BUDGET_STORAGE_UNCONFIRMED", causeCode: "40001" };
  };
  const prepared = await f.service().prepare(job, context("lease"));
  for (let i = 0; i < 2; i++) assert.equal((await prepared.context.modelCallBudget.reserve(request)).ok, false);
  assert.equal(prepared.context.signal.reason.code, "INDEX_MODEL_BUDGET_PERSISTENCE_UNCONFIRMED");
  assert.equal(prepared.context.signal.reason.causeCode, "40001");
  assert.equal(writes, 1);
});
