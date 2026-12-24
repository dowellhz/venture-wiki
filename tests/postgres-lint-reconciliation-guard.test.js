"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lockLintReconciliation } = require("../storage/postgres/quality/postgres-lint-reconciliation-guard.js");
test("lint dispatch requires the exact coordinator identity and evaluates time after locking", async () => {
  const namespace = "remediation-reconciliation-v1";
  const lease = { taskId: `${namespace}:open-findings`, leaseId: "owner" };
  const noQuery = { query: () => assert.fail("invalid identity must not query") };
  assert.equal((await lockLintReconciliation(noQuery, undefined, namespace)).fenced, false);
  for (const invalid of [null, {}, { ...lease, leaseId: "" }, { ...lease, taskId: "fact-audit-reconciliation-v1:published" }]) {
    assert.equal((await lockLintReconciliation(noQuery, invalid, namespace)).code, "LINT_RECONCILIATION_LEASE_LOST");
  }
  for (const live of [false, true]) {
    const client = { query: async (sql, params) => {
      assert.match(sql, /AS MATERIALIZED/); assert.match(sql, /FOR UPDATE/);
      assert.match(sql, /lease_expires_at > clock_timestamp\(\)/);
      assert.match(sql, /owner_type='coordination'/);
      assert.deepEqual(params, [lease.taskId, namespace, "open-findings", lease.leaseId]);
      return { rows: live ? [{ task_id: lease.taskId }] : [] };
    } };
    assert.equal((await lockLintReconciliation(client, lease, namespace)).ok, live);
  }
});
