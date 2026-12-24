"use strict";
const assert = require("node:assert/strict");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { createPostgresLintStore, replaceLintStateWithClient, mergeLintStateWithClient, syncLintTables } = require("../../storage/postgres/postgres-lint-store.js");
const { captureLintSnapshot } = require("../../storage/postgres/quality/postgres-lint-snapshot-writer.js");

async function verifyLintSnapshots({ query, withClient }) {
  const initial = { id: "snapshot-finding", status: "open", targetId: "snapshot-entry", targetType: "entry" };
  const worker = { ...initial, detail: { patch: "visible worker result", requiresReaudit: true } };
  const execution = { id: "snapshot-execution", status: "succeeded", targetId: initial.targetId };
  await query("INSERT INTO wiki_lint_findings (id,status,target_id,data) VALUES ($1,$2,$3,$4::jsonb)", [initial.id, initial.status, initial.targetId, JSON.stringify(initial)]);
  const options = { dateOrNull: value => value || null, writeAppStateValueWithClient: async () => {} };
  const store = createPostgresLintStore({ query, withClient, getPool: async () => ({ query }), ensureSchema: async () => {}, readAppStateValues: async () => ({}), ...options });
  const snapshot = await store.readLintState();
  assert.deepEqual(snapshot.lintSnapshot.findings.find(row => row.id === initial.id), initial);
  await query("UPDATE wiki_lint_findings SET data=$2::jsonb WHERE id=$1", [initial.id, JSON.stringify(worker)]);
  await query("INSERT INTO wiki_lint_executions (id,data) VALUES ($1,$2::jsonb)", [execution.id, JSON.stringify(execution)]);
  const stale = { lintFindings: [{ ...initial, status: "resolved" }], lintSnapshot: captureLintSnapshot({ lintFindings: [initial] }) };
  for (const write of [replaceLintStateWithClient, mergeLintStateWithClient, syncLintTables]) {
    await assert.rejects(withClient(client => withTransaction(client, tx => write(tx, stale, options))), { code: "LINT_SNAPSHOT_CONFLICT" });
    await withClient(client => withTransaction(client, tx => write(tx, { lintFindings: [], lintExecutions: [] }, options)));
    assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [initial.id])).rows[0].data, worker);
    assert.deepEqual((await query("SELECT data FROM wiki_lint_executions WHERE id=$1", [execution.id])).rows[0].data, execution);
  }
  // Fresh targeted reinspection can still update the finding. It is not frozen.
  const fresh = await store.readLintScanState({ entryIds: [initial.targetId] });
  fresh.lintFindings = [{ ...worker, status: "resolved" }];
  await store.writeLintState(fresh, { merge: true });
  assert.equal(fresh.lintSnapshot.findings[0].status, "resolved");
  fresh.lintFindings = [{ ...worker, status: "open" }];
  await store.writeLintState(fresh, { merge: true });
  assert.equal((await query("SELECT status FROM wiki_lint_findings WHERE id=$1", [initial.id])).rows[0].status, "open");
  // A later conflict rolls back an earlier new row in the same scan transaction.
  const partial = { ...stale, lintFindings: [{ id: "aaa-snapshot-partial", status: "open" }, ...stale.lintFindings] };
  await assert.rejects(store.writeLintState(partial), { code: "LINT_SNAPSHOT_CONFLICT" });
  assert.equal((await query("SELECT id FROM wiki_lint_findings WHERE id='aaa-snapshot-partial'")).rowCount, 0);
  const deleted = await store.readLintScanState({ entryIds: [initial.targetId] });
  deleted.lintFindings = [{ ...worker, status: "resolved" }];
  await query("DELETE FROM wiki_lint_findings WHERE id=$1", [initial.id]);
  await assert.rejects(store.writeLintState(deleted), { code: "LINT_SNAPSHOT_CONFLICT" });
  assert.equal((await query("SELECT id FROM wiki_lint_findings WHERE id=$1", [initial.id])).rowCount, 0);
}
module.exports = { verifyLintSnapshots };
