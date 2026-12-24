"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createContentConnectionTaskService
} = require("../content-relation/content-connection-task-service.js");

test("content connection task service queues the owner and incoming refresh", async () => {
  const enqueued = [];
  const service = createContentConnectionTaskService({
    repository: {
      readEntryProjectionTarget: async () => ({
        sourceRevision: "hash_1",
        isContentConnectable: true
      }),
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: "task_1", ...task } });
      },
      enqueueIncomingContentConnectionTasks: async () => (
        Result.ok({ enqueued: 1, ownerIds: ["report_2"] })
      )
    },
    connectionPlannerService: { isEnabled: () => true },
    enabled: true
  });

  const result = await service.enqueueEntryConnections("report_1", {
    actor: "索引 worker",
    reason: "search-index-completed",
    sourceRevision: "forged",
    force: true
  });

  assert.equal(result.ok, true);
  assert.equal(enqueued[0].sourceRevision, "hash_1");
  assert.equal(enqueued[0].requeueCompleted, true);
  assert.deepEqual(result.incomingRefresh.ownerIds, ["report_2"]);
});

test("content connection task service skips disabled planners", async () => {
  const service = createContentConnectionTaskService({
    connectionPlannerService: { isEnabled: () => true },
    enabled: false
  });

  const result = await service.enqueueEntryConnections("report_1");

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "content-connection-planner-disabled");
});

test("unconfirmed enqueue cannot schedule incoming refresh or report success", async () => {
  for (const receipt of [undefined, Result.ok(), Result.ok({ task: {} })]) {
    const service = createContentConnectionTaskService({
      enabled: true, connectionPlannerService: { isEnabled: () => true },
      repository: {
        readEntryProjectionTarget: async () => ({ isContentConnectable: true }),
        enqueueProjectionTask: async () => receipt,
        enqueueIncomingContentConnectionTasks: async () => assert.fail("owner admission must be confirmed first")
      }
    });
    assert.equal((await service.enqueueEntryConnections("report")).ok, false);
  }
});
