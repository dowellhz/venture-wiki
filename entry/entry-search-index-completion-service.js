"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createEntrySearchIndexCompletionService({
  contentRelationService,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function afterIndex({ entryId, context = {} } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required");
    if (!contentRelationService?.enqueueEntryConnections) {
      return Result.ok({
        entryId: id,
        skipped: true,
        reason: "content-relation-service-unavailable"
      });
    }
    const queued = await contentRelationService.enqueueEntryConnections(id, {
      actor: context.actor || "条目检索索引",
      reason: "search-index-completed",
      force: true
    });
    if (queued?.ok === false) {
      return Result.fail(queued.error || "content connection enqueue failed", {
        entryId: id,
        contentConnections: queued
      });
    }
    await audit.record("entry.search_index.connections_queued", {
      actor: context.actor || "条目检索索引",
      entryId: id,
      skipped: Boolean(queued?.skipped),
      reason: queued?.reason || "",
      taskId: queued?.task?.id || "",
      deduplicated: Boolean(queued?.deduplicated)
    }).catch(() => {});
    return Result.ok({
      entryId: id,
      ...queued
    });
  }

  return { afterIndex };
}

module.exports = { createEntrySearchIndexCompletionService };
