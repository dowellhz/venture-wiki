"use strict";
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const assert = require("node:assert/strict");
const { createPostgresRemediationQueueStore } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { checkRemediationExecutionChain } = require("../../storage/postgres/quality/postgres-remediation-execution-guard.js");
const { lockJobExecutionWithClient } = require("../../storage/postgres/jobs/postgres-job-execution-guard.js");
const { decideRemediationQueueAction } = require("../../quality/wiki-lint-remediation-queue-policy.js");
const { remediationChainKey } = require("../../quality/wiki-lint-remediation-chain.js");

async function verifyRemediationExecution({ query, withClient }) {
  const entryId = "repair-execution-entry";
  const findingId = "repair-execution-finding";
  const candidateKey = "repair-execution-candidate";
  const taskId = "repair-execution-business";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId, JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: [] })]);
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [findingId,
    JSON.stringify({ id: findingId, targetType: "entry", targetId: entryId, status: "open", category: "thin_company_intro" })]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [candidateKey, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: taskId })]);
  const queue = createPostgresRemediationQueueStore({ withClient, mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status,
    payload: row.payload, checkpoint: row.checkpoint, result: row.result }) });
  const enqueue = () => queue.enqueueRemediationJob({ entryId, findingId, targetField: "summary" }, { decideNext: decideRemediationQueueAction });
  const root = (await enqueue()).job;
  const key = remediationChainKey(root.payload);
  const marker = (await query("SELECT value FROM wiki_app_state WHERE key=$1", [key])).rows[0].value;
  await query("UPDATE wiki_jobs SET status='running',lease_id='owner',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [root.id]);
  const ledgerKey = `radar-model-budget-v1:${taskId}`;
  const ledger = { taskId, calls: [] };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints (task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`, [ledgerKey, candidateKey, JSON.stringify(ledger)]);
  const identity = { kind: "remediation-job", jobId: root.id, leaseId: "owner", entryId, candidateKey, taskId };
  const store = createPostgresRadarModelBudgetStore({ withClient });
  assert.equal((await store.readRadarModelBudget(identity)).ok, true);
  for (const patch of [{ attempt: 2 }, { inputRevision: "b".repeat(64) }, { retryLimit: 99 },
    { retryDeadline: new Date(Date.now() + 2 * 86400000).toISOString() }]) {
    await query("UPDATE wiki_jobs SET payload=$2::jsonb WHERE id=$1", [root.id, JSON.stringify({ ...root.payload, ...patch })]);
    assert.equal((await store.readRadarModelBudget(identity)).code, "REMEDIATION_HISTORY_REQUIRED");
  }
  await query("UPDATE wiki_jobs SET payload=$2::jsonb WHERE id=$1", [root.id, JSON.stringify(root.payload)]);
  await query("DELETE FROM wiki_app_state WHERE key=$1", [key]);
  assert.equal((await store.readRadarModelBudget(identity)).code, "REMEDIATION_HISTORY_REQUIRED");
  await query("INSERT INTO wiki_app_state (key,value) VALUES ($1,$2::jsonb)", [key, JSON.stringify(marker)]);

  await withClient(async blocker => {
    await blocker.query("BEGIN");
    try {
      await blocker.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [key]);
      await withClient(async tx => {
        await tx.query("BEGIN");
        try {
          await tx.query("SET LOCAL lock_timeout='100ms'");
          assert.equal((await lockJobExecutionWithClient(tx, identity)).ok, true);
          assert.equal((await checkRemediationExecutionChain(tx, root.id, root.payload)).ok, true);
        } finally { await tx.query("ROLLBACK"); }
      });
    } finally { await blocker.query("ROLLBACK"); }
  });

  const deadline = new Date(Date.now() + 400).toISOString();
  await query("UPDATE wiki_jobs SET payload=$2::jsonb WHERE id=$1", [root.id, JSON.stringify({ ...root.payload, retryDeadline: deadline })]);
  await query("UPDATE wiki_app_state SET value=$2::jsonb WHERE key=$1", [key, JSON.stringify({ ...marker, retryDeadline: deadline })]);
  let writes = 0;
  const delayed = createPostgresRadarModelBudgetStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (sql.includes("UPDATE wiki_pipeline_stage_checkpoints")) { writes++; await client.query("SELECT pg_sleep(0.6)"); }
    return result;
  } })) });
  assert.equal((await delayed.writeRadarModelBudget(identity, { taskId, calls: [{ id: "reservation" }] }, { expectedRevision: 1 })).code,
    "REMEDIATION_DEADLINE_EXCEEDED");
  assert.equal(writes, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data, ledger);
  await query("UPDATE wiki_jobs SET payload=$2::jsonb,status='failed' WHERE id=$1", [root.id, JSON.stringify(root.payload)]);
  await query("UPDATE wiki_app_state SET value=$2::jsonb WHERE key=$1", [key, JSON.stringify(marker)]);
  const child = (await enqueue()).job;
  const jobs = createPostgresJobStore({ query, withClient, getPool: async () => ({ query }), ensureSchema: async () => {} });
  const before = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [child.id])).rows[0];
  const waiting = await jobs.claimJob(child.id, { expectedVersion: before.version, leaseId: "premature", nowMs: Date.now() + 86400000 });
  assert.equal(waiting.deferred, true);
  assert.equal(waiting.reason, "REMEDIATION_NOT_DUE");
  assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id=$1", [child.id])).rows[0], before);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data, ledger);
  await query("UPDATE wiki_jobs SET status='running',lease_id='child',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [child.id]);
  assert.equal((await store.readRadarModelBudget({ ...identity, jobId: child.id, leaseId: "child" })).code, "REMEDIATION_NOT_DUE");
  const dueAt = (await query("SELECT clock_timestamp() AS now")).rows[0].now.toISOString();
  await query("UPDATE wiki_jobs SET status='queued',lease_id='',lease_expires_at=NULL,payload=jsonb_set(payload,'{notBefore}',to_jsonb($2::text)) WHERE id=$1", [child.id, dueAt]);
  await query("UPDATE wiki_app_state SET value=jsonb_set(value,'{notBefore}',to_jsonb($2::text)) WHERE key=$1", [key, dueAt]);
  const due = await jobs.claimJob(child.id, { expectedVersion: before.version, leaseId: "on-time", nowMs: 0 });
  assert.equal(due.status, "running");
  assert.equal(due.id, child.id);
  assert.equal(due.payload.attempt, 2);
  assert.deepEqual(due.checkpoint, before.checkpoint);
  assert.deepEqual((await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data, ledger);
  // Even a generic administrative revival of an old job cannot bypass the current head.
  await query("UPDATE wiki_jobs SET status='running',lease_id='owner',lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [root.id]);
  assert.equal((await store.readRadarModelBudget(identity)).code, "REMEDIATION_HISTORY_REQUIRED");
}
module.exports = { verifyRemediationExecution };
