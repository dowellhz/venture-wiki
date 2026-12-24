"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRelationModelBudgetContextService } = require("../content-relation/relation-model-budget-context-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createRelationModelBudgetRepository } = require("../storage/postgres/content-relation/postgres-relation-model-budget-repository.js");
const { getContentRelationConfig } = require("../shared/runtime-config/task-config.js");
const task = { id: "relation", ownerType: "wiki_entry", ownerId: "report", projectorKey: "content_connection_planner_v1" };
const execution = { taskId: task.id, executionId: "owner" };
const policy = { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000, outputTokenLimit: 50 };
const request = { operation: "content_connection_planning", model: "fixture", requestRevision: "input", maxTokens: 100 };
function fixture() {
  let checkpoint = null, revision = 0, refuse = false;
  const lateWrites = [];
  const repository = {
    readProjectionModelBudget: async () => ({ ok: true, checkpoint: structuredClone(checkpoint), revision }),
    writeProjectionModelBudget: async (_task, _execution, next, options) => {
      assert.equal(options.expectedRevision, revision);
      if (refuse) return { ok: false, error: "unconfirmed" };
      checkpoint = structuredClone(next); revision++;
      return { ok: true, revision };
    },
    writeLateProjectionModelArtifact: async (...args) => { lateWrites.push(args); return { ok: true }; }
  };
  const service = (overrides = {}) => createRelationModelBudgetContextService({ repository,
    createBudgetService: createModelCallBudgetService, policy, now: () => 1000, ...overrides });
  return { repository, service, snapshot: () => checkpoint, lateWrites, refuse: () => { refuse = true; } };
}

test("local relation budget freezes limits across fresh executions and changed inputs", async () => {
  const f = fixture();
  const opened = await f.service().prepare(task, { relationExecution: execution });
  assert.equal(opened.ok, true);
  assert.equal(typeof opened.context.lateModelArtifactStore.write, "function");
  await opened.context.lateModelArtifactStore.write({ connections: [] }, { requestKey: "a".repeat(64) });
  assert.equal(f.lateWrites.length, 1);
  assert.equal(f.lateWrites[0][0], task);
  assert.equal(f.lateWrites[0][1], execution);
  assert.equal(f.snapshot().calls.length, 0, "budget identity is durable before any call");
  const reserved = await opened.context.modelCallBudget.reserve(request);
  assert.equal(reserved.ok, true);
  await opened.context.modelCallBudget.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 20 });
  const resumed = await f.service({ policy: { ...policy, maxCalls: 100 } }).prepare(
    { ...task, sourceRevision: "new-input", attempts: 0 }, { relationExecution: { ...execution, executionId: "takeover" } });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.context.modelCallOutputTokenLimit, 50);
  assert.equal((await resumed.context.modelCallBudget.reserve({ ...request, requestRevision: "new" })).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(f.snapshot().calls.length, 1);
  assert.equal(f.snapshot().limits.maxCalls, 1);
});

test("uncertain calls remain charged, expiry stops new calls but permits opening artifacts", async () => {
  const f = fixture();
  const opened = await f.service().prepare(task, { relationExecution: execution });
  await opened.context.modelCallBudget.reserve(request);
  const resumed = await f.service({ now: () => 61000 }).prepare(task, { relationExecution: execution });
  assert.equal(resumed.ok, true);
  assert.equal((await resumed.context.modelCallBudget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(f.snapshot().calls[0].status, "reserved");
});

test("unconfirmed initialization or reservation never provides free model execution", async () => {
  const f = fixture(); f.refuse();
  assert.equal((await f.service().prepare(task, { relationExecution: execution })).ok, false);
  const g = fixture();
  const opened = await g.service().prepare(task, { relationExecution: execution });
  g.refuse();
  assert.equal((await opened.context.modelCallBudget.reserve(request)).code, "MODEL_BUDGET_STORAGE_UNCONFIRMED");
  assert.equal(g.snapshot().calls.length, 0);
});

test("radar context retains its original budget without opening another allowance", async () => {
  const original = { modelCallBudget: {}, modelCallOutputTokenLimit: 512 };
  const service = createRelationModelBudgetContextService({ repository: {
    readProjectionModelBudget: async () => assert.fail("must retain original candidate budget")
  } });
  assert.equal((await service.prepare(task, original)).context, original);
});

function repositoryFixture(data, loseAfterWrite = false) {
  const statements = []; let writes = 0;
  const tx = { query: async (sql, params) => {
    statements.push(sql);
    if (sql.includes("execution_owner")) return { rows: loseAfterWrite && writes ? [] : [{
      owner_type: task.ownerType, owner_id: task.ownerId, projector_key: task.projectorKey, data
    }] };
    if (sql.includes("UPDATE content_relation_projection_tasks")) { writes++; return { rows: [{ id: params[0] }] }; }
    return { rows: [] };
  } };
  return { repo: createRelationModelBudgetRepository({ postgresWikiStore: { withClient: fn => fn(tx) } }), statements, writes: () => writes };
}

test("relation budget store refuses legacy history, missing ledgers and expired writes", async () => {
  const legacy = repositoryFixture({});
  assert.equal((await legacy.repo.readProjectionModelBudget(task, execution)).code, "RELATION_MODEL_BUDGET_MIGRATION_REQUIRED");
  const missing = repositoryFixture({ localModelBudgetVersion: 1, localModelBudgetRevision: 3 });
  assert.equal((await missing.repo.readProjectionModelBudget(task, execution)).ok, false);
  const f = fixture(); await f.service().prepare(task, { relationExecution: execution });
  const expired = repositoryFixture({ localModelBudgetVersion: 1 }, true);
  assert.equal((await expired.repo.writeProjectionModelBudget(task, execution, f.snapshot(), { expectedRevision: 0 })).ok, false);
  assert.equal(expired.writes(), 1);
  assert.equal(expired.statements.at(-1), "ROLLBACK");
});

test("relation budget store rejects consumption reset, policy inflation, and foreign settlement", async () => {
  const f = fixture();
  const opened = await f.service().prepare(task, { relationExecution: execution });
  await opened.context.modelCallBudget.reserve(request);
  const checkpoint = f.snapshot();
  const stored = { localModelBudgetVersion: 1, localModelBudgetRevision: 2, localModelBudget: checkpoint };
  for (const patch of [{ calls: [] }, { limits: { ...checkpoint.limits, maxCalls: 100 } }, { startedAt: 2000 },
    { calls: [{ ...checkpoint.calls[0], status: "succeeded", actualTokens: 0, completedAt: 2000 }] }]) {
    const repo = repositoryFixture(stored);
    const owner = patch.calls?.[0]?.status === "succeeded" ? { ...execution, executionId: "other" } : execution;
    assert.equal((await repo.repo.writeProjectionModelBudget(task, owner, { ...checkpoint, ...patch }, { expectedRevision: 2 })).ok, false);
    assert.equal(repo.writes(), 0);
  }
});

test("relation budget runtime policy reads explicit environment and bounds invalid values", () => {
  assert.deepEqual(getContentRelationConfig({ CONTENT_RELATION_MODEL_MAX_CALLS: "2", CONTENT_RELATION_MODEL_MAX_TOKENS: "5000",
    CONTENT_RELATION_MODEL_MAX_DURATION_MS: "120000", CONTENT_RELATION_MODEL_OUTPUT_TOKENS: "300" }).modelBudget,
  { maxCalls: 2, maxTokens: 5000, maxDurationMs: 120000, outputTokenLimit: 300 });
  assert.equal(getContentRelationConfig({ CONTENT_RELATION_MODEL_MAX_CALLS: "9999" }).modelBudget.maxCalls, 100);
});
