"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLintReconciliationService } = require("../quality/wiki-lint-reconciliation-service.js");
test("shared lint reconciliation throttles disabled work without acquiring or replacing its cursor", async () => {
  let checks = 0, at = 0;
  const service = createLintReconciliationService({ store: {}, namespace: "test", key: "key", cursorField: "afterId",
    targetField: "id", auditEvent: "test", errorCode: "test", isEnabled: async () => { checks++; return false; },
    lease: { acquire: () => assert.fail("disabled work cannot claim") }, now: () => at, intervalMs: 1000 });
  assert.equal((await service.runIfDue()).reason, "disabled");
  assert.equal((await service.runIfDue()).reason, "not_due"); assert.equal(checks, 1);
  at = 1000; await service.runIfDue(); assert.equal(checks, 2);
});


test("shared lint reconciliation stops at its time budget without advancing past unfinished targets", async () => {
  let at = 0, saved;
  const seen = [];
  const release = async () => {};
  release.signal = new AbortController().signal; release.lease = { taskId: "test:key", leaseId: "owner" };
  const service = createLintReconciliationService({ store: {
    readPipelineCheckpoint: async () => ({ namespace: "test", key: "key" }),
    writePipelineCheckpoint: async (_id, cursor) => { saved = structuredClone(cursor); return { ok: true }; }
  }, lease: { acquire: async () => release }, namespace: "test", key: "key", cursorField: "afterId", targetField: "id",
  auditEvent: "test", errorCode: "test", now: () => at, maxBatchDurationMs: 100,
  readTargets: async () => ["a", "b"], enqueueTarget: async id => { seen.push(id); at = 100; return { ok: true, queued: true }; } });
  const result = await service.runIfDue();
  assert.equal(result.timeLimited, true); assert.deepEqual(seen, ["a"]);
  assert.equal(saved.afterId, "a"); assert.equal(saved.lastBatch.timeLimited, true);
});
