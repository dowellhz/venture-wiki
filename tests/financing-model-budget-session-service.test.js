"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingModelBudgetSessionService } = require("../radar-company/financing-model-budget-session-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");

const identity = { taskId: "task", candidateKey: "candidate", jobId: "job1", leaseId: "lease1" };
const policy = { maxCalls: 1, maxTokens: 1000, maxDurationMs: 100000 };
const initial = { version: 1, taskId: "task", startedAt: 1, limits: policy, calls: [] };
const request = { operation: "analysis", model: "test", requestRevision: "hash", maxTokens: 100 };

test("retired ledger cannot be replaced by a fresh initial checkpoint or new policy", async () => {
  const retired = { version: 2, kind: "retired-model-budget", taskId: "task", chargedTokens: 999 };
  const service = createFinancingModelBudgetSessionService({ store: {
    readRadarModelBudget: async () => ({ ok: true, checkpoint: retired }),
    writeRadarModelBudget: () => assert.fail("no writes")
  }, createBudgetService: () => assert.fail("no new budget"), initializeCheckpoint: () => assert.fail("no new grant") });
  const result = await service.open({ identity, policy, initialCheckpoint: initial });
  assert.equal(result.code, "RADAR_MODEL_BUDGET_RETIRED");
  assert.equal(result.retryable, false);
  assert.equal(result.retirement.chargedTokens, 999);
});

function fixture() {
  let checkpoint = null;
  let revision = null;
  let owner = { ...identity };
  const store = {
    readRadarModelBudget: async () => ({ ok: true, checkpoint, revision }),
    writeRadarModelBudget: async (execution, next, options) => {
      if (execution.jobId !== owner.jobId || execution.leaseId !== owner.leaseId || options.expectedRevision !== revision) {
        return { ok: false, conflict: true };
      }
      checkpoint = structuredClone(next);
      revision = (revision || 0) + 1;
      return { ok: true, revision };
    }
  };
  const service = createFinancingModelBudgetSessionService({ store,
    createBudgetService: options => createModelCallBudgetService({ ...options, now: () => 2, createId: () => "call1" }) });
  return { service, stored: () => checkpoint, rebind: next => { owner = next; } };
}

test("missing ledger requires an explicit historical checkpoint and cannot silently reset usage", async () => {
  const { service } = fixture();
  assert.equal((await service.open({ identity, policy })).code, "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED");
  assert.equal((await service.open({ identity, policy, initialCheckpoint: { ...initial, taskId: "other" } })).ok, false);
});

test("new job attempt shares business ledger and preserves pre-crash reservation", async () => {
  const { service, stored, rebind } = fixture();
  const first = await service.open({ identity, policy, initialCheckpoint: initial });
  assert.equal((await first.budget.reserve(request)).ok, true);
  const nextIdentity = { ...identity, jobId: "job2", leaseId: "lease2" };
  rebind(nextIdentity);
  const next = await service.open({ identity: nextIdentity, policy, initialCheckpoint: initial });
  assert.equal((await next.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await first.budget.settle({ reservationId: "call1", status: "succeeded", actualTokens: 1 })).ok, false);
  assert.equal(stored().calls[0].status, "reserved");
});

test("two sessions cannot overwrite each other's reservations from the same revision", async () => {
  const { service, stored } = fixture();
  const [a, b] = await Promise.all([service.open({ identity, policy, initialCheckpoint: initial }),
    service.open({ identity, policy, initialCheckpoint: initial })]);
  const results = await Promise.all([a.budget.reserve(request), b.budget.reserve(request)]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(stored().calls.length, 1);
});

test("ordinary radar execution exposes a late artifact writer bound to its original claim", async () => {
  const writes = [];
  const store = {
    readRadarModelBudget: async () => ({ ok: true, checkpoint: initial, revision: 1, candidate: {} }),
    writeRadarModelBudget: async () => ({ ok: true, revision: 2 }),
    writeLateRadarModelArtifact: async (...args) => { writes.push(args); return { ok: true }; }
  };
  const service = createFinancingModelBudgetSessionService({ store,
    createBudgetService: () => ({ reserve: async () => ({ ok: true }) }) });
  const opened = await service.open({ identity, policy });
  assert.equal(opened.ok, true);
  assert.equal(typeof opened.lateModelArtifactStore.write, "function");
  await opened.lateModelArtifactStore.write({ body: "late" }, { requestKey: "a".repeat(64) });
  assert.deepEqual(writes, [[identity, { body: "late" }, { requestKey: "a".repeat(64) }]]);
});

test("candidate and scan work expose late retention", async () => {
  const store = {
    readRadarModelBudget: async () => ({ ok: true, checkpoint: initial, revision: 1, candidate: {} }),
    writeRadarModelBudget: async () => ({ ok: true, revision: 2 }),
    writeLateRadarModelArtifact: async () => ({ ok: true })
  };
  const service = createFinancingModelBudgetSessionService({ store,
    createBudgetService: () => ({ reserve: async () => ({ ok: true }) }) });
  const candidate = await service.open({ identity: { kind: "candidate-work", taskId: "task",
    candidateKey: "candidate", leaseId: "lease", version: 3 }, policy });
  assert.equal(typeof candidate.lateModelArtifactStore.write, "function");
  const scan = await service.open({ identity: { kind: "scan-job", taskId: "task",
    jobId: "scan", leaseId: "lease" }, policy });
  assert.equal(typeof scan.lateModelArtifactStore.write, "function");
  for (const kind of ["classification-job", "fact-audit-job", "remediation-job", "ceo-recovery-job",
    "person-enrichment-job"]) {
    const published = await service.open({ identity: { kind, taskId: "task", candidateKey: "candidate",
      entryId: "entry", jobId: `${kind}-job`, leaseId: "lease" }, policy });
    assert.equal(typeof published.lateModelArtifactStore.write, "function");
  }
  const relation = await service.open({ identity: { kind: "relation-projection", taskId: "task",
    candidateKey: "candidate", entryId: "entry", jobId: "relation", leaseId: "lease" }, policy });
  assert.equal(typeof relation.lateModelArtifactStore.write, "function");
});
