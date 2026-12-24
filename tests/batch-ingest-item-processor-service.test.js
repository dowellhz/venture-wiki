"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createBatchIngestItemProcessor,
  classifyBatchIngestError,
  trimIngestResult,
  retainProgressEvents,
  isAbortError
} = require("../ingest/batch-ingest-item-processor-service.js");

function createFixture({ ingestMaterials, itemTimeoutMs, maxAttempts, entryVersionService, vectorCleanupService, auditFails = false } = {}) {
  const calls = [];
  const processor = createBatchIngestItemProcessor({
    queueStore: {
      markSucceeded: async (...args) => calls.push(["succeeded", ...args]),
      markDiscarded: async (...args) => calls.push(["discarded", ...args]),
      requeueItem: async (...args) => calls.push(["requeued", ...args]),
      updateProgress: async (...args) => calls.push(["progress", ...args])
    },
    ingestService: { ingestMaterials },
    entryVersionService,
    vectorCleanupService,
    appendAuditEvent: async (...args) => {
      calls.push(["audit", ...args]);
      if (auditFails) throw new Error("audit unavailable");
    },
    now: () => "2026-07-14T00:00:00.000Z",
    itemTimeoutMs,
    maxAttempts,
    onError: (error) => calls.push(["progress-error", error.message])
  });
  return { processor, calls };
}

function item(overrides = {}) {
  return {
    id: "item-1",
    batchId: "batch-1",
    uploader: "tester",
    companyName: "Acme",
    attempts: 1,
    payload: [{ filename: "acme.md" }],
    ...overrides
  };
}

test("batch item processor records success, progress and optional entry version", async () => {
  let context;
  const fixture = createFixture({
    ingestMaterials: async (_payload, nextContext) => {
      context = nextContext;
      nextContext.reportProgress({ stage: "analysis", stageIndex: "2", message: "working", entryId: "entry-1" });
      nextContext.reportProgress();
      return { ok: true, entryId: "entry-1", entryTitle: "Acme", autoApproved: 1, draftId: "draft-1", addedDrafts: "2", ignored: true };
    },
    entryVersionService: { recordBatchEntryVersion: async () => ({ id: "version-1", versionNo: 3 }) },
    auditFails: true
  });

  await fixture.processor.processItem(item({ progressEvents: [] }));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.jobId, "item-1");
  assert.equal(context.signal.aborted, false);
  assert.equal(fixture.calls.some(([type]) => type === "succeeded"), true);
  const success = fixture.calls.find(([type]) => type === "succeeded")[2];
  assert.deepEqual(success, {
    ok: true,
    entryId: "entry-1",
    entryTitle: "Acme",
    companyName: "Acme",
    autoApproved: true,
    draftId: "draft-1",
    addedDrafts: 2
  });
  assert.equal(fixture.calls.filter(([type]) => type === "progress").length, 2);
});

test("batch item processor discards terminal failures and cleans vectors", async () => {
  const fixture = createFixture({
    ingestMaterials: async () => ({ ok: false }),
    vectorCleanupService: { cleanupDiscardedItemVectors: async () => ({ deleted: 4 }) }
  });

  await fixture.processor.processItem(item({ uploader: "", batchId: "", companyName: "" }));

  assert.deepEqual(fixture.calls.find(([type]) => type === "discarded").slice(1), ["item-1", "入库失败"]);
  const audit = fixture.calls.find(([type, eventType]) => type === "audit" && eventType === "batch_ingest.item.discarded");
  assert.deepEqual(audit[2].vectorDelete, { deleted: 4 });
  assert.equal(audit[2].actor, "批量导入");
});

test("batch item processor requeues retryable failures and discards exhausted attempts", async () => {
  for (const [message, attempts, expected] of [
    ["State changed during long-running task", 1, "requeued"],
    ["fetch failed: ECONNRESET", 1, "requeued"],
    ["503 service unavailable", 1, "requeued"],
    ["validation failed", 1, "discarded"],
    ["socket hang up", 2, "discarded"]
  ]) {
    const fixture = createFixture({ ingestMaterials: async () => { throw new Error(message); }, maxAttempts: 2 });
    await fixture.processor.processItem(item({ attempts }));
    assert.equal(fixture.calls.some(([type]) => type === expected), true, message);
  }
});

test("batch item processor requeues aborts and abortActive cancels running work", async () => {
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const fixture = createFixture({
    ingestMaterials: async (_payload, { signal }) => new Promise((_resolve, reject) => {
      started();
      signal.addEventListener("abort", () => reject(Object.assign(new Error("任务已终止"), { name: "AbortError" })), { once: true });
    })
  });

  const processing = fixture.processor.processItem(item());
  await startedPromise;
  fixture.processor.abortActive();
  await processing;

  assert.equal(fixture.calls.some(([type]) => type === "requeued"), true);
  fixture.processor.abortActive();
});

test("batch item processor times out and respects retry limit", async () => {
  const run = async (attempts, expected) => {
    const fixture = createFixture({ ingestMaterials: async () => new Promise(() => {}), itemTimeoutMs: 5, maxAttempts: 2 });
    await fixture.processor.processItem(item({ attempts }));
    assert.equal(fixture.calls.some(([type]) => type === expected), true);
  };
  await run(1, "requeued");
  await run(2, "discarded");
});

test("batch item processor helpers cover error classes and defensive defaults", () => {
  for (const message of ["timeout", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "network down", "429 rate limit", "500", "502 bad gateway", "504 gateway timeout", "too many requests"]) {
    assert.equal(classifyBatchIngestError(new Error(message)).retryable, true, message);
  }
  for (const message of ["不能为空", "请输入", "未找到正文", "解析出正文失败", "不支持的文件", "ordinary failure"]) {
    assert.equal(classifyBatchIngestError(new Error(message)).retryable, false, message);
  }
  assert.equal(isAbortError({ name: "AbortError" }), true);
  assert.equal(isAbortError(new Error("The operation was aborted")), true);
  assert.equal(isAbortError(new Error("ordinary")), false);
  assert.deepEqual(trimIngestResult(), { ok: false, entryId: "", entryTitle: "", companyName: "", autoApproved: false, draftId: "", addedDrafts: 0 });
  assert.deepEqual(trimIngestResult({ ok: 1, entryTitle: "Fallback", addedDrafts: "bad" }).companyName, "Fallback");
  assert.deepEqual(retainProgressEvents(null), []);
  assert.deepEqual(retainProgressEvents(Array.from({ length: 90 }, (_, index) => index)), Array.from({ length: 80 }, (_, index) => index + 10));
});
