"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntrySearchIndexCompletionService
} = require("../entry/entry-search-index-completion-service.js");

test("search index completion queues content connections with an explicit reason", async () => {
  const calls = [];
  const audits = [];
  const service = createEntrySearchIndexCompletionService({
    contentRelationService: {
      enqueueEntryConnections: async (entryId, options) => {
        calls.push({ entryId, options });
        return { ok: true, task: { id: "task_connection_1" }, deduplicated: false };
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.afterIndex({
    entryId: "entry_1",
    context: { actor: "索引 worker" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{
    entryId: "entry_1",
    options: {
      actor: "索引 worker",
      reason: "search-index-completed",
      force: true
    }
  }]);
  assert.equal(result.task.id, "task_connection_1");
  assert.equal(audits[0].type, "entry.search_index.connections_queued");
});

test("search index completion is an observable no-op without relation service", async () => {
  const service = createEntrySearchIndexCompletionService();

  const result = await service.afterIndex({ entryId: "entry_1" });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "content-relation-service-unavailable");
});
