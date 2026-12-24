"use strict";

const { Result } = require("../shared/result.js");

function createContentConnectionTaskService({
  repository,
  connectionPlannerService,
  enabled = false
} = {}) {
  async function enqueueEntryConnections(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!enabled || !connectionPlannerService?.isEnabled?.()) {
      return Result.ok({
        entryId: id,
        skipped: true,
        reason: "content-connection-planner-disabled"
      });
    }
    const target = repository.readEntryProjectionTarget
      ? await repository.readEntryProjectionTarget(id)
      : null;
    if (!target) return Result.fail("Entry not found", { entryId: id });
    if (!target.isContentConnectable) {
      return Result.ok({
        entryId: id,
        skipped: true,
        reason: "entry-type-not-connectable"
      });
    }
    const queued = await repository.enqueueProjectionTask({
      ownerType: "wiki_entry",
      ownerId: id,
      projectorKey: "content_connection_planner_v1",
      sourceRevision: target.sourceRevision || "",
      actor: options.actor || "",
      reason: options.reason || "",
      requeueCompleted: options.force === true
    });
    if (queued?.ok !== true) return queued || Result.fail("内容连接任务持久化未确认");
    if (!queued.task?.id) return Result.fail("内容连接任务持久化未确认", { code: "CONTENT_CONNECTION_ENQUEUE_UNCONFIRMED" });
    const incoming = options.refreshIncoming !== false && repository.enqueueIncomingContentConnectionTasks
      ? await repository.enqueueIncomingContentConnectionTasks({
          targetEntryId: id,
          limit: 100
        })
      : Result.ok({ enqueued: 0, ownerIds: [] });
    if (incoming.ok === false) return incoming;
    return Result.ok({
      entryId: id,
      task: queued.task,
      deduplicated: queued.deduplicated === true,
      incomingRefresh: {
        enqueued: Number(incoming.enqueued || 0),
        ownerIds: incoming.ownerIds || []
      }
    });
  }

  return { enqueueEntryConnections };
}

module.exports = { createContentConnectionTaskService };
