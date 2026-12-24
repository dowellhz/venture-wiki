"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createContentConnectionCanaryService
} = require("../content-relation/content-connection-canary-service.js");
const { Result } = require("../shared/result.js");

test("canary preview is read-only and reports selection readiness", async () => {
  let planned = 0;
  const service = createContentConnectionCanaryService({
    repository: {
      listContentConnectionCanaryEntries: async (options) => {
        assert.equal(options.limit, 20);
        assert.equal(options.recentDays, 365);
        assert.equal(options.projectorKey, "content_connection_planner_v1");
        assert.equal(options.scope, "recent_industry");
        return [
          entry("entry_1", { recent: true, contentIsolated: true }),
          entry("entry_2", { searchIndexReady: false })
        ];
      }
    },
    enqueueEntryConnections: async () => {
      planned += 1;
      return Result.ok();
    }
  });

  const result = await service.preview({ limit: 99, recentDays: 999 });

  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(planned, 0);
  assert.deepEqual(result.metrics, {
    selectedEntries: 2,
    recentEntries: 1,
    contentIsolatedEntries: 1,
    searchIndexReadyEntries: 1,
    searchIndexMissingEntries: 1
  });
});

test("canary dispatch reports durable task identities without claiming model or review outcomes", async () => {
  const requested = [], auditEvents = [];
  const entries = ["pending", "running", "failed", "completed", "dead_letter", "missing_receipt", "storage_failure", "disabled"]
    .map(id => entry(id));
  entries.push(entry("missing_index", { searchIndexReady: false }));
  const service = createContentConnectionCanaryService({
    repository: { listContentConnectionCanaryEntries: async () => entries },
    enqueueEntryConnections: async (id, options) => {
      requested.push(id);
      assert.equal(options.sourceRevision, undefined);
      assert.equal(options.force, undefined);
      if (id === "missing_receipt") return Result.ok();
      if (id === "storage_failure") return Result.fail("storage unavailable");
      if (id === "disabled") return Result.ok({ skipped: true, reason: "planner-disabled" });
      return Result.ok({ task: { id: `task_${id}`, status: id }, deduplicated: id !== "pending" });
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    now: () => new Date("2026-07-31T12:34:56.000Z")
  });
  const result = await service.execute({ execute: true, limit: 9, force: true });
  assert.equal(result.ok, true);
  assert.equal(result.batchId, "content_connection_canary_20260731123456000");
  assert.equal(requested.length, 8);
  assert.deepEqual(result.results.map(item => item.status), [
    "queued", "queued", "queued", "completed", "blocked", "failed", "failed", "no_op", "deferred"
  ]);
  assert.equal(result.results[1].taskId, "task_running");
  assert.equal(result.results[1].taskStatus, "running");
  assert.equal(result.results[1].deduplicated, true);
  assert.deepEqual(result.metrics, {
    selectedEntries: 9, attemptedEntries: 8, queuedEntries: 3, completedEntries: 1,
    blockedEntries: 1, noOpEntries: 1, deferredEntries: 1, failedEntries: 2
  });
  assert.equal(result.metrics.acceptedConnections, undefined);
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].type, "content_relation.connection_canary.dispatched");
  assert.equal(auditEvents[0].detail.results[1].taskId, "task_running");
});

test("public planner and canary composition queue authoritative revisions without inline model calls", async () => {
  const { createContentRelationService } = require("../content-relation/content-relation-service.js");
  const enqueued = [];
  const service = createContentRelationService({
    config: { workerEnabled: true, contentConnectionsEnabled: true },
    postgresWikiStore: { isEnabled: () => true },
    repository: {
      listContentConnectionCanaryEntries: async () => [entry("report")],
      enqueueIncomingContentConnectionTasks: async () => assert.fail("canary batch must not fan out to unrelated owners"),
      readEntryProjectionTarget: async () => ({ isContentConnectable: true, sourceRevision: "current-revision" }),
      enqueueProjectionTask: async task => {
        enqueued.push(task);
        return Result.ok({ task: { ...task, id: "durable-task", status: "pending" }, deduplicated: enqueued.length > 1 });
      }
    },
    fetchImpl: async () => assert.fail("admission must not call the model"),
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" })
  });
  const direct = await service.planEntryConnections("report", { force: true, sourceRevision: "forged" });
  const canary = await service.runConnectionCanary({ execute: true });
  assert.equal(direct.task.id, "durable-task");
  assert.equal(canary.results[0].taskId, "durable-task");
  assert.equal(canary.results[0].status, "queued");
  assert.equal(canary.results[0].deduplicated, true);
  assert.equal(enqueued.length, 2);
  assert.ok(enqueued.every(task => task.sourceRevision === "current-revision" && !task.requeueCompleted));
});

test("disabled worker cannot silently accept a canary model execution", async () => {
  const { createContentRelationService } = require("../content-relation/content-relation-service.js");
  const service = createContentRelationService({
    config: { workerEnabled: false, contentConnectionsEnabled: true },
    repository: {
      listContentConnectionCanaryEntries: async () => [entry("report")],
      enqueueProjectionTask: async () => assert.fail("disabled worker must not queue work")
    }
  });
  const result = await service.runConnectionCanary({ execute: true });
  assert.equal(result.results[0].status, "no_op");
  assert.equal(result.metrics.queuedEntries, 0);
});

test("canary execution requires an explicit write intent", async () => {
  const service = createContentConnectionCanaryService({
    repository: { listContentConnectionCanaryEntries: async () => [] },
    enqueueEntryConnections: async () => Result.ok(),
  });

  const result = await service.execute();

  assert.equal(result.ok, false);
  assert.match(result.error, /execute=true/);
});

function entry(entryId, overrides = {}) {
  return {
    entryId,
    title: `报告 ${entryId}`,
    entryType: "行业",
    updatedAt: "2026-07-31T00:00:00.000Z",
    sourceRevision: `hash_${entryId}`,
    recent: false,
    contentIsolated: false,
    searchIndexReady: true,
    selectionReasons: ["content_isolated"],
    ...overrides
  };
}
