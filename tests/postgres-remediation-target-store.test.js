"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRemediationTargetStore } = require("../storage/postgres/quality/postgres-remediation-target-store.js");
test("repair scan uses bounded keyset ordering and only authoritative open published radar findings", async () => {
  const calls = [];
  const store = createPostgresRemediationTargetStore({ query: async (sql, params) => {
    calls.push({ sql, params }); return { rows: [{ id: "b" }] };
  } });
  assert.deepEqual(await store.readRemediationTargets({ afterFindingId: "a", limit: 2 }), ["b"]);
  assert.deepEqual(calls[0].params, ["a", 2]);
  assert.match(calls[0].sql, /finding.status='open'/); assert.match(calls[0].sql, /EXISTS/);
  assert.match(calls[0].sql, /candidate.workflow_outcome='published'/);
  assert.match(calls[0].sql, /entry.id=finding.target_id/);
  assert.match(calls[0].sql, /finding.target_type='entry'/);
  assert.match(calls[0].sql, /finding.data->>'targetId'=finding.target_id/);
  assert.match(calls[0].sql, /ORDER BY finding.id COLLATE "C" LIMIT \$2/);
  await assert.rejects(store.readRemediationTargets({ limit: 101 }), /Invalid/);
  assert.equal(calls.length, 1);
});
test("repair scan requires an explicit enabled value and rejects inconsistent finding projections", async () => {
  for (const value of [undefined, {}, { remediationEnabled: false }, { remediationEnabled: "true" }, { remediationEnabled: true }]) {
    const store = createPostgresRemediationTargetStore({ query: async () => ({ rows: value ? [{ value }] : [] }) });
    assert.equal(await store.isRemediationReconciliationEnabled(), value?.remediationEnabled === true);
  }
  let row = { id: "f", status: "resolved", data: { id: "f", status: "open" } };
  const store = createPostgresRemediationTargetStore({ query: async (_sql, params) => {
    assert.deepEqual(params, ["f"]); return { rows: row ? [row] : [] };
  } });
  await assert.rejects(store.readRemediationFinding("f"), /projection mismatch/);
  row.status = "open"; assert.equal((await store.readRemediationFinding("f")).id, "f");
  row = null; assert.equal(await store.readRemediationFinding("f"), null);
});
