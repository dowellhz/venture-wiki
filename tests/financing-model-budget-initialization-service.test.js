"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingModelBudgetInitializationService } = require("../radar-company/financing-model-budget-initialization-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createFinancingModelBudgetSessionService } = require("../radar-company/financing-model-budget-session-service.js");
const policy = { maxCalls: 2, maxTokens: 100, maxDurationMs: 1000, outputTokenLimit: 50 };
const identity = { taskId: "task", jobId: "job", leaseId: "lease", candidateKey: "candidate" };
const request = { operation: "analysis", model: "test", requestRevision: "hash", maxTokens: 40 };

test("initialization reserves unknown history and records exactly one bounded recovery grant", async () => {
  const initializer = createFinancingModelBudgetInitializationService({ getPolicy: () => policy, now: () => 1000 });
  const candidate = { autoIngestAttempts: 3, autoIngestDraftId: "draft", createdAt: "1970-01-01T00:00:00.100Z" };
  const result = initializer.initialize({ identity, candidate });
  assert.equal(result.ok, true);
  assert.equal(result.checkpoint.startedAt, 100);
  assert.equal(result.checkpoint.migration.history.autoIngestAttempts, 3);
  assert.equal(result.checkpoint.migration.history.retainedDraftId, "draft");
  assert.equal(result.checkpoint.migrationReserve.usageUnknown, true);
  assert.equal(result.checkpoint.migration.recoveryGrant.expiresAt, 2000);
  let sequence = 0;
  const budget = createModelCallBudgetService({ taskId: "task", attemptId: "attempt", policy: result.checkpoint.limits,
    checkpoint: result.checkpoint, now: () => 1000, createId: () => String(++sequence), saveCheckpoint: async () => ({ ok: true }) });
  assert.equal((await budget.reserve(request)).ok, true);
  assert.equal((await budget.reserve(request)).ok, true);
  assert.equal((await budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(candidate.autoIngestAttempts, 3);
});

test("reopening an existing ledger does not issue another grant or change its deadline", async () => {
  let stored = null;
  let revision = null;
  let initializations = 0;
  let clock = 1000;
  const initializer = createFinancingModelBudgetInitializationService({ getPolicy: () => policy, now: () => clock });
  const service = createFinancingModelBudgetSessionService({
    initializeCheckpoint: args => { initializations += 1; return initializer.initialize(args); },
    createBudgetService: options => createModelCallBudgetService({ ...options, now: () => clock, createId: () => "call" }),
    store: { readRadarModelBudget: async () => ({ ok: true, checkpoint: stored, revision, candidate: {} }),
      writeRadarModelBudget: async (_identity, checkpoint, options) => {
        assert.equal(options.expectedRevision, revision);
        stored = structuredClone(checkpoint);
        return { ok: true, revision: revision = (revision || 0) + 1 };
      } }
  });
  const first = await service.open({ identity });
  assert.equal((await first.budget.reserve(request)).ok, true);
  clock = 2000;
  const resumed = await service.open({ identity: { ...identity, jobId: "next", leaseId: "new" } });
  assert.equal(initializations, 1);
  assert.equal((await resumed.budget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(stored.migration.recoveryGrant.expiresAt, 2000);
});

test("corrupt migration reserve and invalid policy cannot reset historical allocation", () => {
  const initializer = createFinancingModelBudgetInitializationService({ getPolicy: () => ({ ...policy, maxCalls: -1 }) });
  assert.equal(initializer.initialize({ identity }).ok, false);
  const valid = createFinancingModelBudgetInitializationService({ getPolicy: () => policy, now: () => 1000 }).initialize({ identity }).checkpoint;
  assert.throws(() => createModelCallBudgetService({ taskId: "task", attemptId: "attempt", policy: valid.limits,
    checkpoint: { ...valid, migrationReserve: { ...valid.migrationReserve, tokens: -1 } },
    saveCheckpoint: async () => ({ ok: true }) }), /historical model budget reserve/);
  const missingReserve = structuredClone(valid);
  delete missingReserve.migrationReserve;
  assert.throws(() => createModelCallBudgetService({ taskId: "task", attemptId: "attempt", policy: valid.limits,
    checkpoint: missingReserve, saveCheckpoint: async () => ({ ok: true }) }), /historical model budget reserve/);
});
