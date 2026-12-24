"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const { createPostgresTaskArtifactRetentionStore } = require("../storage/postgres/task-artifacts/postgres-task-artifact-retention-store.js");
function fixture({ referenced = false, unconfirmed = false, invalid = false, sizes = [20], lateArtifacts = 0, freshLateArtifacts = 0 } = {}) {
  const statements = [];
  let cursor = { version: 1, afterTaskId: "" };
  const data = retireModelBudgetCheckpoint({ version: 1, taskId: "task", startedAt: 100,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 }, calls: [] }, { nowMs: 2000, fingerprint: "source" }).checkpoint;
  if (invalid) data.taskId = "other";
  const query = async (sql, params) => {
    statements.push({ sql, params });
    if (sql.startsWith("SELECT value FROM wiki_app_state")) return { rows: [{ value: cursor }] };
    if (sql.startsWith("UPDATE wiki_app_state")) { cursor = JSON.parse(params[1]); return { rows: [{ key: params[0] }] }; }

    if (sql.includes("AS now_ms")) return { rows: [{ now_ms: "90000000" }] };
    if (sql.includes("SELECT ledger.task_id")) return { rows: params[1] ? [] : [{ task_id: "task", ledger_id: "ledger", owner_id: "candidate", data }] };
    if (sql.includes("AS referenced")) return { rows: [{ referenced }] };
    if (sql.includes("active_late_artifacts")) return { rows: [{
      active_late_artifacts: lateArtifacts + freshLateArtifacts,
      retireable_late_artifacts: lateArtifacts
    }] };
    if (sql.startsWith("UPDATE wiki_late_task_artifacts")) {
      return { rows: Array.from({ length: lateArtifacts }, (_, index) => ({ request_key: String(index) })) };
    }
    if (sql.includes("SELECT digest,byte_size")) return { rows: sizes.map((size, index) => ({ digest: String(index), byte_size: size })) };
    if (sql.includes("DELETE FROM wiki_task_artifacts")) return { rows: unconfirmed ? [] : params[1].map(index => ({ byte_size: sizes[Number(index)] })) };
    return { rows: [{ task_id: "task" }] };
  };
  return { statements, store: createPostgresTaskArtifactRetentionStore({ withClient: run => run({ query }) }) };
}
test("cleanup deletes only payload and marks owner without changing original quotas or bindings", async () => {
  const { store, statements } = fixture();
  const result = await store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 });
  assert.equal(result.deletedArtifacts, 1);
  assert.equal(result.deletedBytes, 20);
  const writes = statements.filter(item => /^(UPDATE|DELETE)/.test(item.sql));
  assert.equal(writes.length, 2);
  assert.match(writes[0].sql, /retired_at=COALESCE/);
  assert.match(writes[1].sql, /DELETE FROM wiki_task_artifacts /);
  assert.equal(statements.at(-1).sql, "COMMIT");
});
test("old late artifacts become metadata tombstones while fresh late output remains readable", async () => {
  const old = fixture({ lateArtifacts: 1 });
  const cleaned = await old.store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 });
  assert.equal(cleaned.retiredLateArtifacts, 1);
  assert.equal(cleaned.deletedArtifacts, 1);
  assert.ok(old.statements.find(item => item.sql.startsWith("UPDATE wiki_late_task_artifacts")));

  const fresh = fixture({ lateArtifacts: 1, freshLateArtifacts: 1 });
  const retained = await fresh.store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 });
  assert.equal(retained.deletedArtifacts, 0);
  assert.equal(retained.retained[0].reason, "late-artifact-retention-window");
  assert.equal(fresh.statements.some(item => item.sql.startsWith("UPDATE wiki_late_task_artifacts")), false);
});
test("reference, invalid budget and unconfirmed delete preserve payload; failed writes roll back", async () => {
  for (const option of [{ referenced: true }, { invalid: true }]) {
    const { store, statements } = fixture(option);
    assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 })).deletedArtifacts, 0);
    assert.equal(statements.some(item => /^(UPDATE|DELETE)/.test(item.sql)), false);
  }
  const failed = fixture({ unconfirmed: true });
  await assert.rejects(failed.store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 }), /not confirmed/);
  assert.equal(failed.statements.at(-1).sql, "ROLLBACK");
});
test("preview uses a read-only transaction and no row locks or payload mutation", async () => {
  const { store, statements } = fixture();
  const result = await store.readTaskArtifactRetentionPreview({ afterTaskId: "", minimumAgeMs: 86400000 });
  assert.equal(result.eligibleBytes, 20);
  assert.equal(result.deletedBytes, 0);
  assert(statements.some(item => item.sql === "SET TRANSACTION READ ONLY"));
  assert.equal(statements.some(item => /FOR UPDATE|^UPDATE|^DELETE/.test(item.sql)), false);
});
test("batch byte ceiling bounds payload deletion and malformed parameters cause no IO", async () => {
  const { store, statements } = fixture({ sizes: [40 * 1024 * 1024, 40 * 1024 * 1024] });
  assert.equal((await store.cleanupTaskArtifacts({ limit: 101 })).ok, false);
  assert.equal(statements.length, 0);
  const result = await store.cleanupTaskArtifacts({ afterTaskId: "", minimumAgeMs: 86400000 });
  assert.equal(result.deletedArtifacts, 1);
  assert.equal(result.byteLimitReached, true);
  assert.equal(result.nextTaskId, "task");
});

test("managed cursor advances past protected owners, wraps and does not change during preview", async () => {
  const { store, statements } = fixture({ referenced: true });
  assert.equal((await store.cleanupTaskArtifacts({ minimumAgeMs: 86400000 })).nextTaskId, "task");
  const before = statements.filter(item => item.sql.startsWith("UPDATE wiki_app_state")).length;
  assert.equal((await store.readTaskArtifactRetentionPreview({ minimumAgeMs: 86400000 })).scanned, 0);
  assert.equal(statements.filter(item => item.sql.startsWith("UPDATE wiki_app_state")).length, before);
  assert.equal((await store.cleanupTaskArtifacts({ minimumAgeMs: 86400000 })).nextTaskId, "");
  assert.equal((await store.cleanupTaskArtifacts({ minimumAgeMs: 86400000 })).scanned, 1);
});
