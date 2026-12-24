"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { createProjectionTaskLifecycleRepository } = require("../storage/postgres/content-relation/postgres-relation-projection-task-lifecycle-repository.js");
const { createRelationProjectionWorkerService: createWorker } = require("../content-relation/relation-projection-worker-service.js");

function createRelationProjectionWorkerService(deps) {
  let claimed = false;
  const claim = deps.repository.claimProjectionTasks;
  return createWorker({ ...deps,
    executionService: { run: async (_task, fn) => fn({}) },
    repository: { ...deps.repository, claimProjectionTasks: async options => {
      if (claimed) return [];
      claimed = true;
      return claim(options);
    } }
  });
}

test("relation terminal writes require the exact claimed execution and an acknowledged row", async () => {
  const calls = [];
  let rows = [];
  const repository = createProjectionTaskLifecycleRepository({ postgresWikiStore: {
    query: async (sql, params) => { calls.push({ sql, params }); return { rows }; }
  } });
  for (const method of ["completeProjectionTask", "failProjectionTask"]) {
    assert.equal((await repository[method]("task")).code, "RELATION_PROJECTION_EXECUTION_CONFLICT");
  }
  assert.equal(calls.length, 0);
  for (const method of ["completeProjectionTask", "failProjectionTask"]) {
    const result = await repository[method]("task", { executionId: "old" });
    assert.equal(result.ok, false);
    assert.equal(result.conflict, true);
    assert.equal(calls.at(-1).params.at(-1), "old");
    assert.match(calls.at(-1).sql, /data->>'executionId' = \$/);
  }
  rows = [{ id: "task", status: "completed", data: { executionId: "current" } }];
  assert.equal((await repository.completeProjectionTask("task", { executionId: "current" })).task.id, "task");
});

for (const outcome of ["success", "failure"]) {
  for (const acknowledgment of [undefined, Result.fail("replaced", { conflict: true })]) {
    test(`relation worker exposes unconfirmed ${outcome} without reporting persisted success (${Boolean(acknowledgment)})`, async () => {
      const calls = [];
      const service = createRelationProjectionWorkerService({ repository: {
        claimProjectionTasks: async () => [{ id: "task", ownerType: "wiki_entry", ownerId: "entry",
          projectorKey: "authoritative_entry_v1", status: "running", attempts: 2, data: { executionId: "claim-2" } }],
        completeProjectionTask: async (_id, input) => { calls.push(input); return acknowledgment; },
        failProjectionTask: async (_id, input) => { calls.push(input); return acknowledgment; }
      }, projectionService: { projectEntry: async () => outcome === "success" ? Result.ok() : Result.fail("projector error") } });
      const result = await service.runOnce();
      assert.equal(result.completed, 0);
      assert.equal(result.failed, 0);
      assert.equal(result.conflicts, 1);
      assert.equal(calls.length, 1, "unconfirmed completion must not overwrite the new execution with failure");
      assert.equal(calls[0].executionId, "claim-2");
      assert.equal(result.tasks[0].status, outcome === "success" ? "completion_unconfirmed" : "failure_unconfirmed");
    });
  }
}
