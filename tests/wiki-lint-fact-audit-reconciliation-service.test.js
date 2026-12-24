"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFactAuditReconciliationService, NAMESPACE } = require("../quality/wiki-lint-fact-audit-reconciliation-service.js");
function fixture() {
  let cursor = { namespace: NAMESPACE, key: "published" };
  let at = 100000;
  let owned = false;
  let writeOk = true;
  const controller = new AbortController();
  const enqueued = [];
  const errors = [];
  const records = [];
  const lease = { acquire: async () => {
    if (owned) return null;
    owned = true;
    const release = async () => { owned = false; };
    release.signal = controller.signal;
    release.lease = { taskId: `${NAMESPACE}:published`, leaseId: "owner" };
    return release;
  } };
  const store = { readPipelineCheckpoint: async () => structuredClone(cursor),
    writePipelineCheckpoint: async (_id, next, meta) => {
      assert.equal(meta.leaseId, "owner");
      if (!writeOk) return { ok: false, error: "write unavailable" };
      cursor = structuredClone(next); return { ok: true };
    },
    readFactAuditTargets: async ({ afterEntryId, limit }) => ["a", "b", "c"].filter(id => id > afterEntryId).slice(0, limit),
    enqueueFactAuditJob: async (entryId, options) => { assert.deepEqual(options.coordinationLease, { taskId: `${NAMESPACE}:published`, leaseId: "owner" }); enqueued.push(entryId); return entryId === "a" ? { ok: false, code: "FACT_AUDIT_HISTORY_REQUIRED", error: "history" } : { ok: true, queued: true, job: { id: `j-${entryId}` } }; } };
  const create = () => createFactAuditReconciliationService({ store, lease, batchSize: 2, intervalMs: 1000, now: () => at,
    reportError: error => errors.push(error.message), appendAuditEvent: async (_type, record) => records.push(record) });
  return { create, enqueued, errors, records, controller, store, cursor: () => cursor, advance: () => { at += 1000; }, failWrite: () => { writeOk = false; } };
}
test("automatic fact audit reconciliation resumes its cursor after restart and records blocked items without starving later entries", async () => {
  const f = fixture();
  const first = await f.create().runIfDue();
  assert.equal(first.failed, 1);
  assert.equal(first.queued, 1);
  assert.equal(f.cursor().afterEntryId, "b");
  assert.equal(f.cursor().lastBatch.outcomes[0].code, "FACT_AUDIT_HISTORY_REQUIRED");
  assert.equal((await f.create().runIfDue()).reason, "not_due");
  f.advance();
  assert.equal((await f.create().runIfDue()).queued, 1);
  assert.deepEqual(f.enqueued, ["a", "b", "c"]);
  assert.equal(f.cursor().afterEntryId, "");
  assert.equal(f.records.length, 2);
});
test("coordination prevents concurrent scans; failed cursor save never pretends the next item was visited", async () => {
  const f = fixture();
  const results = await Promise.all([f.create().runIfDue(), f.create().runIfDue()]);
  assert.equal(results.filter(result => result.reason === "leased_elsewhere").length, 1);
  assert.deepEqual(f.enqueued, ["a", "b"]);
  const failed = fixture(); failed.failWrite();
  assert.equal((await failed.create().runIfDue()).ok, false);
  assert.deepEqual(failed.enqueued, ["a"]);
  assert.equal(failed.cursor().version, undefined);
  assert.equal(failed.errors.length, 1);
});
test("lost coordination lease and malformed scan pages stop without enqueuing an unverified target", async () => {
  const f = fixture(); f.controller.abort();
  assert.equal((await f.create().runIfDue()).ok, false);
  assert.equal(f.enqueued.length, 0);
  const invalid = fixture(); invalid.store.readFactAuditTargets = async () => ["b", "a"];
  assert.equal((await invalid.create().runIfDue()).ok, false);
  assert.deepEqual(invalid.enqueued, ["b"]);
  assert.equal(invalid.cursor().afterEntryId, "b");
});

test("frequent worker polls do not repeatedly query the cursor or hammer a failed database", async () => {
  for (const fail of [false, true]) {
    const f = fixture();
    let reads = 0;
    const read = f.store.readPipelineCheckpoint;
    f.store.readPipelineCheckpoint = async () => { reads++; if (fail) throw new Error("database unavailable"); return read(); };
    const service = f.create();
    await service.runIfDue();
    for (let poll = 0; poll < 10; poll++) await service.runIfDue();
    assert.equal(reads, 1);
    f.advance();
    await service.runIfDue();
    assert.equal(reads, 2);
  }
});
