"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const { createRelationProjectionExecutionService } = require("../content-relation/relation-projection-execution-service.js");
const { withRelationExecutionTransaction } = require("../storage/postgres/content-relation/postgres-relation-execution-guard.js");
const task = { id: "task", data: { executionId: "claim" } };

test("projection execution renews before work and aborts transport when renewal fails", async () => {
  let tick, cancelled = false, calls = 0;
  const service = createRelationProjectionExecutionService({
    repository: { renewProjectionTask: async (id, identity) => {
      assert.equal(id, "task");
      assert.equal(identity.executionId, "claim");
      return ++calls === 1 ? Result.ok() : Result.fail("taken over");
    } }, scheduleInterval: fn => { tick = fn; return 1; }, cancelInterval: () => { cancelled = true; }
  });
  const result = await service.run(task, async context => {
    assert.deepEqual(context.relationExecution, { taskId: "task", executionId: "claim" });
    await tick();
    assert.equal(context.signal.aborted, true);
    return Result.ok();
  });
  assert.equal(result.code, "RELATION_PROJECTION_EXECUTION_CONFLICT");
  assert.equal(cancelled, true);
});

test("expired projection never enters its high-cost operation", async () => {
  const service = createRelationProjectionExecutionService({ repository: {
    renewProjectionTask: async () => Result.fail("expired", { conflict: true })
  }, scheduleInterval: () => assert.fail("must not schedule") });
  assert.equal((await service.run(task, () => assert.fail("must not run"))).conflict, true);
});

test("projection failure stops and awaits an in-flight renewal before releasing its timer", async () => {
  let tick, finish, calls = 0, cleared = false;
  const service = createRelationProjectionExecutionService({ repository: {
    renewProjectionTask: async () => ++calls === 1 ? Result.ok() : new Promise(resolve => { finish = resolve; })
  }, scheduleInterval: fn => { tick = fn; return 1; }, cancelInterval: () => { cleared = true; } });
  const running = service.run(task, async () => {
    tick();
    throw new Error("operation failed");
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cleared, true);
  finish(Result.ok());
  await assert.rejects(running, /operation failed/);
});

for (const invalidation of ["before", "source", "after"]) {
  test(`projection result transaction rolls back ${invalidation} ownership loss`, async () => {
    const calls = [];
    let checks = 0, writes = 0;
    const tx = { query: async sql => {
      calls.push(sql);
      if (sql.includes("execution_owner")) {
        checks += 1;
        if ((invalidation === "before" && checks === 1) || (invalidation === "after" && checks === 3)) return { rows: [] };
        return { rows: [{ owner_type: "wiki_entry", owner_id: "entry", projector_key: "ai_relation_extraction_v1" }] };
      }
      if (sql.includes("FROM wiki_entries")) return { rows: invalidation === "source" ? [] : [{ id: "entry" }] };
      return { rows: [] };
    } };
    const result = await withRelationExecutionTransaction({ withClient: fn => fn(tx) },
      { taskId: "task", executionId: "claim" },
      { ownerType: "wiki_entry", ownerId: "entry", projectorKey: "ai_relation_extraction_v1", ownerUpdatedAt: "2026-09-29" },
      async () => { writes += 1; return Result.ok(); });
    assert.equal(result.ok, false);
    assert.equal(writes, invalidation === "after" ? 1 : 0);
    assert.equal(calls.at(-1), "ROLLBACK");
  });
}

test("manual extraction facade persists one task and never runs the model in the request", async () => {
  const { createContentRelationService } = require("../content-relation/content-relation-service.js");
  const requests = [];
  const service = createContentRelationService({
    postgresWikiStore: { isEnabled: () => true },
    repository: {
      readEntryProjectionTarget: async () => ({ sourceRevision: "saved-revision" }),
      enqueueProjectionTask: async request => {
        requests.push(request);
        return Result.ok({ task: { id: "task", status: "pending" }, deduplicated: requests.length > 1 });
      }
    },
    config: { workerEnabled: true, aiExtractionEnabled: true },
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "model", apiKey: "unused" })
  });
  const first = await service.extractEntry("entry", { actor: "admin", sourceRevision: "forged", force: true });
  const second = await service.extractEntry("entry", { actor: "admin" });
  assert.equal(first.queued, true);
  assert.equal(first.taskId, "task");
  assert.equal(second.deduplicated, true);
  assert.equal(requests[0].sourceRevision, "saved-revision");
  assert.equal(requests[0].requeueCompleted, undefined);
  assert.equal(requests[0].projectorKey, "ai_relation_extraction_v1");
});
