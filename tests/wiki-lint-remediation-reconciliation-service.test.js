"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRemediationReconciliationService, NAMESPACE } = require("../quality/wiki-lint-remediation-reconciliation-service.js");
function fixture() {
  let at = 1000, cursor = { namespace: NAMESPACE, key: "open-findings" }, enabled = true, owned = false, confirm = true;
  const queued = [], errors = [];
  const controller = new AbortController();
  const store = { isRemediationReconciliationEnabled: async () => enabled,
    readPipelineCheckpoint: async () => structuredClone(cursor),
    writePipelineCheckpoint: async (_id, value) => { if (!confirm) return { ok: false }; cursor = structuredClone(value); return { ok: true }; },
    readRemediationTargets: async ({ afterFindingId, limit }) => ["a", "b", "c"].filter(id => id > afterFindingId).slice(0, limit),
    readRemediationFinding: async id => ({ id, status: "open", targetId: `entry-${id}`, targetType: "entry" }) };
  const routingService = { enqueueExistingFinding: async (finding, context) => {
    assert.deepEqual(context.coordinationLease, { taskId: `${NAMESPACE}:open-findings`, leaseId: "owner" });
    assert.equal(context.signal, controller.signal);
    queued.push(finding.id);
    return { ok: true, handled: true, scheduled: [{ ok: true, queued: true, job: { id: `job-${finding.id}` } }] };
  } };
  const lease = { acquire: async () => {
    if (owned) return null; owned = true;
    const release = async () => { owned = false; };
    release.signal = controller.signal; release.lease = { taskId: `${NAMESPACE}:open-findings`, leaseId: "owner" };
    return release;
  } };
  const create = () => createRemediationReconciliationService({ store, lease, routingService, batchSize: 2, intervalMs: 1000,
    now: () => at, reportError: error => errors.push(error) });
  return { create, store, routingService, controller, queued, errors, cursor: () => cursor,
    advance: () => { at += 1000; }, disable: () => { enabled = false; }, failWrite: () => { confirm = false; } };
}
test("repair reconciliation resumes after restart and completes a cycle without requiring a content scan", async () => {
  const f = fixture();
  assert.equal((await f.create().runIfDue()).queued, 2);
  assert.equal(f.cursor().afterFindingId, "b");
  assert.equal(f.cursor().lastBatch.outcomes[0].findingId, "a");
  assert.equal((await f.create().runIfDue()).reason, "not_due");
  f.advance();
  assert.equal((await f.create().runIfDue()).queued, 1);
  assert.equal(f.cursor().afterFindingId, "");
  assert.deepEqual(f.queued, ["a", "b", "c"]);
});
test("repair reconciliation preserves the cursor on disabled, lost lease and unconfirmed persistence", async () => {
  const disabled = fixture(); disabled.disable();
  assert.equal((await disabled.create().runIfDue()).reason, "disabled"); assert.equal(disabled.queued.length, 0);
  const lost = fixture(); lost.controller.abort();
  assert.equal((await lost.create().runIfDue()).ok, false); assert.equal(lost.queued.length, 0);
  const failed = fixture(); failed.failWrite();
  assert.equal((await failed.create().runIfDue()).ok, false);
  assert.deepEqual(failed.queued, ["a"]); assert.equal(failed.cursor().version, undefined);
});
test("repair reconciliation records blocked findings and skips resolved or non-radar targets", async () => {
  const f = fixture();
  f.store.readRemediationFinding = async id => ({ id, status: id === "b" ? "resolved" : "open" });
  f.routingService.enqueueExistingFinding = async () => ({ ok: false, code: "REMEDIATION_HISTORY_REQUIRED", error: "unknown history" });
  const result = await f.create().runIfDue();
  assert.equal(result.failed, 1); assert.equal(result.blocked, 1); assert.equal(f.cursor().afterFindingId, "b");
  assert.equal(f.cursor().lastBatch.outcomes[0].code, "REMEDIATION_HISTORY_REQUIRED");
  f.advance(); f.routingService.enqueueExistingFinding = async () => ({ ok: true, handled: false });
  assert.equal((await f.create().runIfDue()).blocked, 1);
});
test("repair coordination serializes independent scanners and does not treat exhausted budgets as queued", async () => {
  const f = fixture();
  f.routingService.enqueueExistingFinding = async () => ({ ok: true, handled: true,
    scheduled: [{ ok: true, queued: false, reason: "retry_exhausted" }] });
  const results = await Promise.all([f.create().runIfDue(), f.create().runIfDue()]);
  assert.equal(results.filter(r => r.reason === "leased_elsewhere").length, 1);
  assert.equal(results.find(r => !r.skipped).blocked, 2);
  assert.equal(f.cursor().lastBatch.outcomes[0].code, "retry_exhausted");
});
