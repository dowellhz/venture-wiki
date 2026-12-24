"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceSourceIntent } = require("../radar-company/manual-evidence-source-intent.js");
const { createPostgresManualEvidenceSourceRetryStore } = require("../storage/postgres/radar/postgres-manual-evidence-source-retry-store.js");
const digest = "a".repeat(64), snapshot = { version: 1, ref: `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`, digest, byteSize: 4 };
const intent = createManualEvidenceSourceIntent({ candidateKey: "key", leaseId: "original", version: 3 }, snapshot).intent;
function fixture() {
  let row, now = 1000000; const calls = []; const rows = new Map();
  const store = createPostgresManualEvidenceSourceRetryStore({ withClient: fn => fn({ query: async (sql, values) => {
    calls.push(sql);
    if (sql === "SELECT clock_timestamp() AS at") return { rows: [{ at: new Date(now) }] };
    if (sql.startsWith("SELECT namespace")) return { rows: rows.has(values[0]) ? [rows.get(values[0])] : [] };
    if (sql.startsWith("SELECT *")) { const selected = rows.get(values[0]); return { rows: selected ? [{ ...selected, owned: selected.lease_id === values?.[2] && +selected.lease_expires_at > now }] : [] }; }
    if (sql.startsWith("SELECT owner_id")) { const selected = rows.get(values[0]); return { rows: selected ? [selected] : [] }; }
    if (sql.startsWith("INSERT")) row = { task_id: values[0], namespace: values[1], owner_id: values[2], data: JSON.parse(values[3]), status: "running", revision: (rows.get(values[0])?.revision || 0) + 1, lease_id: values[4], lease_expires_at: new Date(now + 300000) };
    if (sql.startsWith("UPDATE")) row = { ...rows.get(values[0]), data: JSON.parse(values[1]), status: sql.includes("status='waiting'") ? "waiting" : JSON.parse(values[1]).status, revision: rows.get(values[0]).revision + 1, lease_id: "", lease_expires_at: null };
    if (sql.startsWith("INSERT") || sql.startsWith("UPDATE")) rows.set(values[0], row);
    return { rows: sql.includes("RETURNING revision") ? [{ revision: row.revision }] : [] };
  } }) });
  return { store, calls, advance: ms => { now += ms; }, row: () => row, rowById: id => rows.get(id) };
}
test("retry store reserves before work, waits after failure and refuses exhausted history", async () => {
  const f = fixture();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const claimed = await f.store.claimManualEvidenceSourceRecovery(intent, `lease-${attempt}`);
    assert.equal(claimed.claim.attempt, attempt);
    const failed = await f.store.finishManualEvidenceSourceRecovery(claimed.claim, { status: "failed", error: "offline" });
    assert.equal(failed.ok, true); assert.equal(failed.state.attempts, attempt);
    assert.equal((await f.store.claimManualEvidenceSourceRecovery(intent, "early")).claimed, false);
    f.advance(300001);
  }
  assert.equal((await f.store.claimManualEvidenceSourceRecovery(intent, "fourth")).blocked, true);
  assert.equal(f.row().data.status, "blocked"); assert.equal(f.row().data.lastError, "offline");
  assert.ok(f.calls.some(sql => sql.includes("pg_advisory_xact_lock")));
  for (const sql of f.calls) assert.doesNotMatch(sql, /wiki_financing_radar_candidates|wiki_jobs|radar-model-budget/);
});
test("completed retry record is reused and an expired execution cannot finish", async () => {
  const f = fixture(); const first = await f.store.claimManualEvidenceSourceRecovery(intent, "old");
  f.advance(300001);
  assert.equal((await f.store.finishManualEvidenceSourceRecovery(first.claim, { status: "completed" })).code, "RADAR_SOURCE_RETRY_CONFLICT");
  const second = await f.store.claimManualEvidenceSourceRecovery(intent, "new");
  assert.equal(second.claim.attempt, 2);
  assert.equal((await f.store.finishManualEvidenceSourceRecovery(second.claim, { status: "completed" })).ok, true);
  assert.equal((await f.store.claimManualEvidenceSourceRecovery(intent, "again")).completed, true);
  assert.equal(f.row().data.attempts, 2);
});

test("local acknowledgement has a separate bounded ledger and cannot start before reconciliation", async () => {
  const f = fixture();
  assert.equal((await f.store.claimManualEvidenceSourceAcknowledgement(intent, "early")).code, "RADAR_SOURCE_ACK_NOT_READY");
  const body = await f.store.claimManualEvidenceSourceRecovery(intent, "body");
  await f.store.finishManualEvidenceSourceRecovery(body.claim, { status: "completed" });
  const before = structuredClone(f.rowById(body.claim.id));
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ack = await f.store.claimManualEvidenceSourceAcknowledgement(intent, `ack-${attempt}`);
    assert.equal(ack.claim.attempt, attempt); assert.notEqual(ack.claim.id, body.claim.id);
    assert.equal((await f.store.finishManualEvidenceSourceRecovery(ack.claim, { status: "failed", error: "permission denied" })).ok, true);
    f.advance(300001);
  }
  assert.equal((await f.store.claimManualEvidenceSourceAcknowledgement(intent, "fourth")).blocked, true);
  assert.deepEqual(f.rowById(body.claim.id), before);
});
test("reviewed retry grant uses optimistic revision and preserves attempts", async () => {
  const f = fixture();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const claimed = await f.store.claimManualEvidenceSourceRecovery(intent, `lease-${attempt}`);
    await f.store.finishManualEvidenceSourceRecovery(claimed.claim, { status: "failed", error: "offline" });
    f.advance(300001);
  }
  const preview = await f.store.readManualEvidenceSourceRecoveryRetry({ intentId: intent.id, phase: "reconcile" });
  assert.equal(preview.status, "blocked"); assert.equal(preview.attempts, 3); assert.equal(preview.manualGrants, 0);
  const granted = await f.store.grantManualEvidenceSourceRecoveryRetry({ intentId: intent.id, phase: "reconcile",
    expectedRevision: preview.revision, actor: "admin", evidence: "数据库连接已恢复" });
  assert.equal(granted.ok, true); assert.equal(granted.attempts, 3); assert.equal(granted.manualGrants, 1);
  assert.equal((await f.store.grantManualEvidenceSourceRecoveryRetry({ intentId: intent.id, phase: "reconcile",
    expectedRevision: preview.revision, actor: "admin", evidence: "stale" })).code, "RADAR_SOURCE_RETRY_GRANT_CONFLICT");
  assert.equal((await f.store.claimManualEvidenceSourceRecovery(intent, "manual")).claim.attempt, 4);
});

test("source retry retention compacts only old completed rows and commits its cursor atomically", async () => {
  const statements = []; let cursor = { version: 1, afterTaskId: "" };
  const completed = { version: 1, status: "completed", intentId: intent.id, phase: "reconcile",
    attempts: 2, manualGrants: 0, nextAttemptAt: 0, updatedAt: 10, largeHistory: "x".repeat(1000) };
  let saved;
  const query = async (sql, params = []) => {
    statements.push(sql);
    if (sql.includes("SELECT value FROM wiki_app_state")) return { rows: [{ value: cursor }] };
    if (sql.includes("FROM wiki_pipeline_stage_checkpoints WHERE namespace")) {
      return { rows: [{ task_id: `radar-source-retry-v1:${intent.id}`, data: completed,
        revision: 4, stored_bytes: "1200", now_ms: "2000000" }] };
    }
    if (sql.includes("UPDATE wiki_pipeline_stage_checkpoints")) {
      saved = JSON.parse(params[1]); return { rows: [{ stored_bytes: "240" }] };
    }
    if (sql.includes("UPDATE wiki_app_state")) {
      cursor = JSON.parse(params[1]); return { rows: [{ key: params[0] }] };
    }
    return { rows: [] };
  };
  const store = createPostgresManualEvidenceSourceRetryStore({ withClient: action => action({ query }) });
  const preview = await store.readManualEvidenceSourceRetryRetentionPreview({ minimumAgeMs: 86400000, limit: 10 });
  assert.equal(preview.ok, true); assert.equal(preview.eligible, 1); assert.equal(preview.retired, 0);
  const result = await store.runManualEvidenceSourceRetryRetention({ minimumAgeMs: 86400000, limit: 10 });
  assert.equal(result.retired, 1); assert.equal(saved.retired, true); assert.equal(saved.attempts, 2);
  assert.equal(saved.largeHistory, undefined); assert.equal(cursor.afterTaskId, `radar-source-retry-v1:${intent.id}`);
  assert.ok(statements.some(sql => sql.includes("FOR UPDATE SKIP LOCKED")));
});
