"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarBudgetRetentionStore } = require("../storage/postgres/radar/postgres-radar-budget-retention-store.js");

test("budget retirement validates bounds and confirms every write before committing", async () => {
  const calls = [];
  const store = createPostgresRadarBudgetRetentionStore({ stableHash: () => "fingerprint", withClient: fn => fn({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT ledger.task_id")) return { rows: [{ task_id: "key", revision: 3, now_ms: "10000",
        data: { version: 1, taskId: "task", startedAt: 1, limits: { maxCalls: 1, maxTokens: 100, maxDurationMs: 1000 }, calls: [] } }] };
      return { rows: [] };
    }
  }) });
  assert.equal((await store.retireRadarModelBudgets({ minimumAgeMs: 0 })).ok, false);
  assert.equal(calls.length, 0);
  await assert.rejects(store.retireRadarModelBudgets(), /not confirmed/);
  assert.equal(calls.at(-1).sql, "ROLLBACK");
  const select = calls.find(call => call.sql.includes("SELECT ledger.task_id")).sql;
  assert.match(select, /FOR UPDATE OF ledger SKIP LOCKED/);
  assert.match(select, /wiki_financing_radar_candidates/);
  assert.match(select, /wiki_jobs/);
  assert.match(select, /recovery.status <> 'completed'/);
  const update = calls.find(call => call.sql.includes("UPDATE wiki_pipeline")).sql;
  assert.match(update, /expires_at=NULL/);
  assert.match(update, /revision=\$3/);
});

test("retirement preview reads the persisted cursor without locks, writes or changing ledger revisions", async () => {
  const statements = [];
  const store = createPostgresRadarBudgetRetentionStore({ stableHash: () => "hash", withClient: fn => fn({ query: async (sql, params) => {
    statements.push(sql);
    assert.match(sql.trim(), /^SELECT/);
    assert.doesNotMatch(sql, /FOR UPDATE/);
    if (sql.includes("wiki_app_state")) return { rows: [{ value: { version: 1, afterTaskId: "prior-key" } }] };
    assert.equal(params[2], "prior-key");
    return { rows: [{ task_id: "next-key", stored_bytes: "200", now_ms: "10000", data: {
      version: 1, taskId: "task", startedAt: 1, limits: { maxCalls: 1, maxTokens: 100, maxDurationMs: 1000 }, calls: []
    } }] };
  } }) });
  const result = await store.readRadarModelBudgetRetentionPreview();
  assert.equal(result.eligible, 1);
  assert.equal(result.retired, 0);
  assert.equal(result.eligibleBytes, 200);
  assert.equal(result.afterTaskId, "prior-key");
  assert.equal(result.nextTaskId, "next-key");
  assert.equal(statements.length, 2);
});
