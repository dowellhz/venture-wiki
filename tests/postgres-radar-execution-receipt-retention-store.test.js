"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const {
  createPostgresRadarExecutionReceiptRetentionStore
} = require("../storage/postgres/radar/postgres-radar-execution-receipt-retention-store.js");

function fixture({ late = false, invalid = false, unconfirmed = false, lockedOwnerMismatch = false } = {}) {
  const statements = [];
  let cursor = { version: 1, afterJobId: "", afterLeaseId: "" };
  const data = retireModelBudgetCheckpoint({
    version: 1,
    taskId: "task",
    startedAt: 100,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 },
    calls: []
  }, { nowMs: 2000, fingerprint: "source" }).checkpoint;
  if (invalid) data.taskId = "other";
  const query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.startsWith("SELECT value FROM wiki_app_state")) return { rows: [{ value: cursor }] };
    if (sql.startsWith("UPDATE wiki_app_state")) {
      cursor = JSON.parse(params[1]);
      return { rows: [{ key: params[0] }] };
    }
    if (sql.includes("FROM wiki_job_execution_receipts receipt")) {
      return { rows: params[1] || params[2] ? [] : [{
        job_id: "job", lease_id: "lease", job_type: "ingest-materials", task_id: "task",
        candidate_key: "candidate", ledger_id: "radar-model-budget-v1:task",
        ledger_owner_type: "radar_candidate", ledger_owner_id: "candidate", ledger_data: data,
        now_ms: "90000000"
      }] };
    }
    if (sql.includes("FROM wiki_pipeline_stage_checkpoints") && sql.includes("FOR UPDATE")) {
      return { rows: [{ owner_type: "radar_candidate",
        owner_id: lockedOwnerMismatch ? "other" : "candidate", data, now_ms: "90000000" }] };
    }
    if (sql.startsWith("SELECT 1 FROM wiki_late_task_artifacts")) return { rows: late ? [{ "?column?": 1 }] : [] };
    if (sql.startsWith("DELETE FROM wiki_job_execution_receipts")) {
      return { rows: unconfirmed ? [] : [{ job_id: params[0] }] };
    }
    return { rows: [] };
  };
  return {
    statements,
    store: createPostgresRadarExecutionReceiptRetentionStore({ withClient: run => run({ query }) })
  };
}

test("receipt retention deletes only old unreferenced receipts backed by a retired radar budget", async () => {
  const { store, statements } = fixture();
  const result = await store.cleanupRadarExecutionReceipts({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  });
  assert.equal(result.eligible, 1);
  assert.equal(result.deleted, 1);
  const selected = statements.find(item => item.sql.includes("FROM wiki_job_execution_receipts receipt"));
  assert.match(selected.sql, /ledger\.owner_type='radar_candidate'[\s\S]*ledger\.owner_id=receipt\.candidate_key/);
  assert.match(selected.sql, /ledger\.owner_type='radar_scan'[\s\S]*ledger\.owner_id=receipt\.job_id/);
  assert.match(selected.sql, /NOT EXISTS \(SELECT 1 FROM wiki_late_task_artifacts/);
  assert.match(selected.sql, /FOR UPDATE OF receipt SKIP LOCKED/);
  const receiptLock = statements.indexOf(selected);
  const ledgerLock = statements.findIndex(item => item.sql.includes("FROM wiki_pipeline_stage_checkpoints") && item.sql.includes("FOR UPDATE"));
  assert.ok(receiptLock < ledgerLock);
  assert.equal(statements.at(-1).sql, "COMMIT");
});

test("receipt retention revalidates the immutable budget owner after locking", async () => {
  const { store, statements } = fixture({ lockedOwnerMismatch: true });
  const result = await store.cleanupRadarExecutionReceipts({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  });
  assert.equal(result.deleted, 0);
  assert.equal(result.retained[0].reason, "budget-owner-mismatch");
  assert.equal(statements.some(item => item.sql.startsWith("DELETE FROM wiki_job_execution_receipts")), false);
});

test("preview is read-only and reports eligibility without locks or deletion", async () => {
  const { store, statements } = fixture();
  const result = await store.readRadarExecutionReceiptRetentionPreview({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  });
  assert.equal(result.eligible, 1);
  assert.equal(result.deleted, 0);
  assert.ok(statements.some(item => item.sql === "SET TRANSACTION READ ONLY"));
  assert.equal(statements.some(item => /FOR UPDATE|^UPDATE|^DELETE/.test(item.sql)), false);
});

test("late references, invalid tombstones and unconfirmed deletes fail closed", async () => {
  const late = fixture({ late: true });
  const retained = await late.store.cleanupRadarExecutionReceipts({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  });
  assert.equal(retained.deleted, 0);
  assert.equal(retained.retained[0].reason, "late-artifact-reference");

  const invalid = fixture({ invalid: true });
  const rejected = await invalid.store.cleanupRadarExecutionReceipts({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  });
  assert.equal(rejected.deleted, 0);
  assert.equal(rejected.invalid[0].reason, "TASK_ARTIFACT_RETENTION_INVALID_BUDGET");

  const failed = fixture({ unconfirmed: true });
  await assert.rejects(failed.store.cleanupRadarExecutionReceipts({
    afterJobId: "", afterLeaseId: "", minimumAgeMs: 86400000
  }), /not confirmed/);
  assert.equal(failed.statements.at(-1).sql, "ROLLBACK");
});

test("managed composite cursor advances, wraps and rejects malformed bounds before IO", async () => {
  const { store, statements } = fixture();
  const first = await store.cleanupRadarExecutionReceipts({ minimumAgeMs: 86400000 });
  assert.deepEqual([first.nextJobId, first.nextLeaseId], ["job", "lease"]);
  const second = await store.cleanupRadarExecutionReceipts({ minimumAgeMs: 86400000 });
  assert.deepEqual([second.nextJobId, second.nextLeaseId], ["", ""]);
  assert.equal((await store.cleanupRadarExecutionReceipts({ limit: 101 })).ok, false);
  assert.equal(statements.filter(item => item.sql.startsWith("UPDATE wiki_app_state")).length, 2);
});
