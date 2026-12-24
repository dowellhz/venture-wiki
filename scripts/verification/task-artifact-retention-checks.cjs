"use strict";
const assert = require("node:assert/strict");
const { retireModelBudgetCheckpoint } = require("../../ai/model-budget-retirement.js");
const { createPostgresTaskArtifactRetentionStore } = require("../../storage/postgres/task-artifacts/postgres-task-artifact-retention-store.js");
const { createPostgresRadarLateArtifactStore } = require("../../storage/postgres/radar/postgres-radar-late-artifact-store.js");
const {
  createPostgresRadarExecutionReceiptRetentionStore
} = require("../../storage/postgres/radar/postgres-radar-execution-receipt-retention-store.js");
async function verifyTaskArtifactRetention({ pool, query }) {
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const store = createPostgresTaskArtifactRetentionStore({ withClient });
  const taskId = "retention-task", ownerId = "retention-candidate", digest = "a".repeat(64);
  const ledgerId = `radar-model-budget-v1:${taskId}`;
  const checkpoint = retireModelBudgetCheckpoint({ version: 1, taskId, startedAt: 100,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 }, calls: [] },
  { nowMs: 2000, fingerprint: "retention-fixture" }).checkpoint;
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,updated_at)
    VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'completed',$3,now()-interval '40 days')`, [ledgerId, ownerId, JSON.stringify(checkpoint)]);
  await query(`INSERT INTO wiki_task_artifact_owners(task_id,max_artifact_bytes,max_task_bytes,max_artifacts,used_bytes,used_count,used_bindings,created_at)
    VALUES($1,100,200,2,2,1,1,now()-interval '40 days')`, [taskId]);
  await query("INSERT INTO wiki_task_artifacts(task_id,digest,byte_size,payload) VALUES($1,$2,2,'{}')", [taskId, digest]);
  await query("INSERT INTO wiki_task_artifact_bindings(task_id,request_key,digest,byte_size) VALUES($1,$2,$2,2)", [taskId, digest]);
  await query(`INSERT INTO wiki_job_execution_receipts(job_id,lease_id,job_type,terminal_status,task_id,
    candidate_key,attempt_id,terminal_at) VALUES('retention-late-job','retention-late-lease','ingest-materials',
    'failed',$1,$2,'retention-late-job',now()-interval '40 days')`, [taskId, ownerId]);
  await query(`INSERT INTO wiki_late_task_artifacts(task_id,request_key,job_id,lease_id,candidate_key,
    artifact_kind,input_revision,budget_request_revision,reservation_id,digest,byte_size,metadata)
    VALUES($1,$2,'retention-late-job','retention-late-lease',$3,'model-response','old-input',$2,
    'old-reservation',$2,2,'{}')`, [taskId, digest, ownerId]);
  const own = () => query("SELECT used_bytes,used_count,used_bindings,retired_at FROM wiki_task_artifact_owners WHERE task_id=$1", [taskId]);
  const original = (await own()).rows[0];
  await query(`INSERT INTO wiki_task_artifact_owners(task_id,max_artifact_bytes,max_task_bytes,max_artifacts,used_bytes,used_count,created_at)
    VALUES('retention-no-budget',100,200,2,2,1,now()-interval '40 days')`);
  await query("INSERT INTO wiki_task_artifacts(task_id,digest,byte_size,payload) VALUES('retention-no-budget',$1,2,'{}')", [digest]);
  const fresh = await store.readTaskArtifactRetentionPreview({ afterTaskId: "" });
  assert.equal(fresh.eligibleBytes, 0);
  assert.equal(fresh.retained[0].reason, "late-artifact-retention-window");
  await query("UPDATE wiki_late_task_artifacts SET created_at=now()-interval '40 days' WHERE task_id=$1", [taskId]);
  const preview = await store.readTaskArtifactRetentionPreview({ afterTaskId: "" });
  assert.equal(preview.eligibleBytes, 2);
  assert.equal(preview.eligibleLateArtifacts, 1);
  assert.equal(preview.deletedArtifacts, 0);
  assert.deepEqual((await own()).rows[0], original);
  // Retain references even inside nested arrays or terminal jobs. Bind values, never SQL/JSONPath text.
  for (const [table, column, key] of [
    ["wiki_drafts", "data", "id"], ["wiki_sources_core", "data", "id"],
    ["wiki_entries", "data", "id"], ["wiki_entry_versions", "snapshot", "id"],
    ["wiki_app_state", "value", "key"]
  ]) {
    await query(`INSERT INTO ${table}(${key},${column}) VALUES($1,$2)`, ["retention-ref", JSON.stringify({ nested: [{ reference: { taskId } }] })]);
    const retained = await store.cleanupTaskArtifacts({ afterTaskId: "" });
    assert.equal(retained.deletedArtifacts, 0, table);
    assert.equal(retained.retained[0].reason, "retained-reference");
    await query(`DELETE FROM ${table} WHERE ${key}=$1`, ["retention-ref"]);
  }
  for (const column of ["data", "payload", "checkpoint", "result", "progress", "progress_events"]) {
    const reference = column === "payload" ? { candidateKey: ownerId } : { artifact: { taskId } };
    await query(`INSERT INTO wiki_jobs(id,job_type,status,${column}) VALUES('retention-ref','ingest','completed',$1)`,
      [JSON.stringify(column === "progress_events" ? [reference] : reference)]);
    assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0, `retained job ${column}`);
    await query("DELETE FROM wiki_jobs WHERE id='retention-ref'");
  }
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,work_checkpoint) VALUES('retention-other',$1)", [JSON.stringify({ taskId })]);
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0, "candidate work checkpoint");
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key='retention-other'");
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES($1,'{}')", [ownerId]);
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0);
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [ownerId]);
  await query("INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_id) VALUES('retention-ref','radar-job-recovery-v1',$1)", [ownerId]);
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0);
  await query("DELETE FROM wiki_pipeline_stage_checkpoints WHERE task_id='retention-ref'");
  await query("UPDATE wiki_pipeline_stage_checkpoints SET data=$2 WHERE task_id=$1", [ledgerId, JSON.stringify({ ...checkpoint, retiredAt: Date.now() })]);
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).retained[0].reason, "retention-window");
  await query("UPDATE wiki_pipeline_stage_checkpoints SET data=$2 WHERE task_id=$1", [ledgerId, JSON.stringify({ ...checkpoint, chargedCalls: 1 })]);
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).invalid.length, 1);
  await query("UPDATE wiki_pipeline_stage_checkpoints SET data=$2 WHERE task_id=$1", [ledgerId, JSON.stringify(checkpoint)]);
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT task_id FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE", [ledgerId]);
    assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0);
  } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  const failed = createPostgresTaskArtifactRetentionStore({ withClient: run => withClient(client => run({
    query: (sql, params) => client.query(sql.startsWith("DELETE FROM wiki_task_artifacts") ? "SELECT 1/0" : sql,
      sql.startsWith("DELETE FROM wiki_task_artifacts") ? [] : params)
  })) });
  await assert.rejects(failed.cleanupTaskArtifacts({ afterTaskId: "" }), /division by zero/);
  assert.deepEqual((await own()).rows[0], original, "owner retirement rolls back with failed deletion");
  // Persisted cursor shares the deletion transaction and does not become a self-reference.
  const cleaned = await store.cleanupTaskArtifacts();
  assert.equal(cleaned.deletedArtifacts, 1);
  assert.equal(cleaned.deletedBytes, 2);
  assert.equal(cleaned.retiredLateArtifacts, 1);
  const cursor = (await query("SELECT value FROM wiki_app_state WHERE key='taskArtifactRetention:v1'")).rows[0].value;
  assert.equal(cursor.afterTaskId, taskId);
  assert.equal((await store.cleanupTaskArtifacts()).nextTaskId, "");
  const after = (await own()).rows[0];
  assert(after.retired_at);
  assert.deepEqual({ ...after, retired_at: null }, original);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifact_bindings WHERE task_id=$1", [taskId])).rows[0].count, 1);
  const late = (await query("SELECT retired_at FROM wiki_late_task_artifacts WHERE task_id=$1", [taskId])).rows[0];
  assert(late.retired_at);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_job_execution_receipts WHERE job_id='retention-late-job'")).rows[0].count, 1);
  const lateStore = createPostgresRadarLateArtifactStore({ query, withClient });
  assert.equal((await lateStore.readLateRadarModelArtifact({ taskId, requestKey: digest })).code, "RADAR_LATE_ARTIFACT_RETIRED");
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerId])).rows[0].data, structuredClone(checkpoint));
  assert.equal((await store.cleanupTaskArtifacts({ afterTaskId: "" })).deletedArtifacts, 0);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_task_artifacts WHERE task_id='retention-no-budget'")).rows[0].count, 1);

  const receiptStore = createPostgresRadarExecutionReceiptRetentionStore({ withClient });
  await query(`INSERT INTO wiki_job_execution_receipts(job_id,lease_id,job_type,terminal_status,task_id,
    candidate_key,attempt_id,terminal_at) VALUES
    ('retention-orphan-job','retention-orphan-lease','ingest-materials','failed',$1,$2,'retention-orphan-job',now()-interval '40 days'),
    ('retention-fresh-job','retention-fresh-lease','ingest-materials','failed',$1,$2,'retention-fresh-job',now())`,
  [taskId, ownerId]);
  const receiptPreview = await receiptStore.readRadarExecutionReceiptRetentionPreview({
    afterJobId: "", afterLeaseId: ""
  });
  assert.equal(receiptPreview.eligible, 1);
  assert.equal(receiptPreview.deleted, 0);
  const receiptBlocker = await pool.connect();
  try {
    await receiptBlocker.query("BEGIN");
    await receiptBlocker.query(`SELECT job_id FROM wiki_job_execution_receipts
      WHERE job_id='retention-orphan-job' AND lease_id='retention-orphan-lease' FOR UPDATE`);
    assert.equal((await receiptStore.cleanupRadarExecutionReceipts({
      afterJobId: "", afterLeaseId: ""
    })).deleted, 0);
  } finally {
    await receiptBlocker.query("ROLLBACK");
    receiptBlocker.release();
  }
  const receiptCleanup = await receiptStore.cleanupRadarExecutionReceipts();
  assert.equal(receiptCleanup.deleted, 1);
  assert.deepEqual([receiptCleanup.nextJobId, receiptCleanup.nextLeaseId], ["retention-orphan-job", "retention-orphan-lease"]);
  const receiptCursor = (await query(`SELECT value FROM wiki_app_state
    WHERE key='radarExecutionReceiptRetention:v1'`)).rows[0].value;
  assert.equal(receiptCursor.lastBatch.deleted, 1);
  assert.equal((await query(`SELECT count(*)::int AS count FROM wiki_job_execution_receipts
    WHERE job_id='retention-orphan-job'`)).rows[0].count, 0);
  assert.equal((await query(`SELECT count(*)::int AS count FROM wiki_job_execution_receipts
    WHERE job_id IN ('retention-late-job','retention-fresh-job')`)).rows[0].count, 2);

  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,workflow_outcome,data)
    VALUES($1,'published',$2::jsonb)`, [ownerId, JSON.stringify({
    autoIngestEntryId: "retention-published-entry", autoIngestTaskId: taskId
  })]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
    VALUES('retention-published-job','company-directory-classification','running',
      '{"entryId":"retention-published-entry"}','retention-published-lease',clock_timestamp()+interval '1 minute')`);
  await query("UPDATE wiki_jobs SET status='failed',updated_at=clock_timestamp() WHERE id='retention-published-job'");
  assert.deepEqual((await query(`SELECT task_id,candidate_key,entry_id FROM wiki_job_execution_receipts
    WHERE job_id='retention-published-job'`)).rows[0], {
    task_id: taskId, candidate_key: ownerId, entry_id: "retention-published-entry"
  });

  for (const [id, projector] of [["retention-relation", "ai_relation_extraction_v1"],
    ["retention-planner", "content_connection_planner_v1"]]) {
    await query(`INSERT INTO content_relation_projection_tasks(
      id,owner_type,owner_id,projector_key,status,data,lease_expires_at,execution_deadline
    ) VALUES($1,'wiki_entry','retention-published-entry',$2,'running',$3::jsonb,
      clock_timestamp()+interval '1 minute',clock_timestamp()+interval '2 minutes')`,
    [id, projector, JSON.stringify({ executionId: `${id}-lease`, modelBudgetVersion: 1 })]);
    await query("UPDATE content_relation_projection_tasks SET status='failed',updated_at=clock_timestamp() WHERE id=$1", [id]);
  }
  assert.deepEqual((await query(`SELECT task_id,candidate_key FROM wiki_job_execution_receipts
    WHERE job_id='retention-relation'`)).rows[0], { task_id: taskId, candidate_key: ownerId });
  assert.deepEqual((await query(`SELECT task_id,candidate_key FROM wiki_job_execution_receipts
    WHERE job_id='retention-planner'`)).rows[0], { task_id: "", candidate_key: "" });

  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,workflow_outcome,data) VALUES
    ('retention-ambiguous-a','published',$1::jsonb),
    ('retention-ambiguous-b','published',$2::jsonb)`, [
    JSON.stringify({ autoIngestEntryId: "retention-ambiguous-entry", autoIngestTaskId: "ambiguous-a" }),
    JSON.stringify({ autoIngestEntryId: "retention-ambiguous-entry", autoIngestTaskId: "ambiguous-b" })
  ]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
    VALUES('retention-ambiguous-job','wiki-lint-fact-audit','running',
      '{"entryId":"retention-ambiguous-entry"}','retention-ambiguous-lease',clock_timestamp()+interval '1 minute')`);
  await query("UPDATE wiki_jobs SET status='failed',updated_at=clock_timestamp() WHERE id='retention-ambiguous-job'");
  assert.deepEqual((await query(`SELECT task_id,candidate_key FROM wiki_job_execution_receipts
    WHERE job_id='retention-ambiguous-job'`)).rows[0], { task_id: "", candidate_key: "" });

  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data)
    VALUES('retention-unpublished',$1::jsonb)`, [JSON.stringify({
    autoIngestEntryId: "retention-unpublished-entry", autoIngestTaskId: "retention-unpublished-task"
  })]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
    VALUES('retention-unpublished-job','company-ceo-recovery','running',
      '{"entryId":"retention-unpublished-entry"}','retention-unpublished-lease',clock_timestamp()+interval '1 minute')`);
  await query("UPDATE wiki_jobs SET status='failed',updated_at=clock_timestamp() WHERE id='retention-unpublished-job'");
  assert.deepEqual((await query(`SELECT task_id,candidate_key FROM wiki_job_execution_receipts
    WHERE job_id='retention-unpublished-job'`)).rows[0], { task_id: "", candidate_key: "" });

  await query(`UPDATE wiki_job_execution_receipts SET terminal_at=now()-interval '40 days'
    WHERE job_id IN ('retention-published-job','retention-relation','retention-planner',
      'retention-ambiguous-job','retention-unpublished-job')`);
  await query(`INSERT INTO wiki_job_execution_receipts(job_id,lease_id,job_type,terminal_status,task_id,
    candidate_key,attempt_id,terminal_at) VALUES('retention-wrong-owner','retention-wrong-owner-lease',
    'ingest-materials','failed',$1,'retention-other-owner','retention-wrong-owner',now()-interval '40 days')`, [taskId]);
  await query(`DELETE FROM wiki_financing_radar_candidates
    WHERE candidate_key IN ($1,'retention-ambiguous-a','retention-ambiguous-b','retention-unpublished')`, [ownerId]);
  await receiptStore.cleanupRadarExecutionReceipts({ afterJobId: "", afterLeaseId: "" });
  assert.equal((await query(`SELECT count(*)::int AS count FROM wiki_job_execution_receipts
    WHERE job_id IN ('retention-published-job','retention-relation')`)).rows[0].count, 0);
  assert.equal((await query(`SELECT count(*)::int AS count FROM wiki_job_execution_receipts
    WHERE job_id IN ('retention-planner','retention-ambiguous-job','retention-unpublished-job',
      'retention-wrong-owner')`)).rows[0].count, 4);
}
module.exports = { verifyTaskArtifactRetention };
