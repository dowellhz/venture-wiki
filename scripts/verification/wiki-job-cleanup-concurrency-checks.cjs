"use strict";

const assert = require("node:assert/strict");
const { createWikiJobCleanupStore } = require("../../storage/jobs/wiki-job-cleanup-store.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { finalizeJobWithClient } = require("../../storage/postgres/jobs/postgres-job-write-repository.js");

async function verifyWikiJobCleanupConcurrency({ pool, query }) {
  await verifyHeavyResultTrimFence({ pool, query });
  await verifyTerminalDeletionFence({ pool, query });
  await verifyFinalizationIdentity({ pool, query });
}

async function verifyFinalizationIdentity({ pool, query }) {
  const id = "finalization-identity-check";
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,data,version,lease_id,lease_expires_at)
    VALUES($1,'fixture-finalize','running','{}'::jsonb,$2::jsonb,1,'fixture-lease',clock_timestamp()+interval '1 minute')`,
  [id, JSON.stringify({ id, type: "fixture-finalize", status: "running", version: 1 })]);
  const client = await pool.connect();
  try {
    const job = { id, type: "fixture-finalize", status: "completed", leaseId: "fixture-lease",
      result: { retained: true }, completedAt: new Date().toISOString() };
    assert.equal((await finalizeJobWithClient(client, { ...job, type: "forged-type" })).rows.length, 0);
    assert.equal((await finalizeJobWithClient(client, { ...job, status: "queued" })).rows.length, 0);
    let row = (await query("SELECT status,job_type,version FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    assert.equal(row.status, "running"); assert.equal(row.job_type, "fixture-finalize"); assert.equal(Number(row.version), 1);
    assert.equal((await finalizeJobWithClient(client, job)).rows.length, 1);
    row = (await query("SELECT status,job_type,version,result,data,lease_id,lease_expires_at FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    assert.equal(row.status, "completed"); assert.equal(row.job_type, "fixture-finalize");
    assert.equal(Number(row.version), 2); assert.deepEqual(row.result, { retained: true });
    assert.equal(row.lease_id, ""); assert.equal(row.lease_expires_at, null);
    assert.equal(row.data.terminalExecution.version, 1);
    assert.equal(row.data.terminalExecution.jobId, id);
    assert.equal(row.data.terminalExecution.leaseId, "fixture-lease");
    assert.equal(row.data.terminalExecution.terminalStatus, "completed");
    assert.match(row.data.terminalExecution.leaseExpiresAt, /^\d{4}-\d{2}-\d{2}/u);
    assert.match(row.data.terminalExecution.recordedAt, /^\d{4}-\d{2}-\d{2}/u);
  } finally { client.release(); }
}

async function verifyHeavyResultTrimFence({ pool, query }) {
  const id = "job_financing_radar_cleanup-heavy-concurrency";
  await insertOldTerminalJob(query, id, true);
  const owner = await pool.connect();
  const cleanup = await pool.connect();
  try {
    await moveToQueuedWithoutCommit(owner, id);
    const pid = Number((await cleanup.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
    const store = createWikiJobCleanupStore({ query: (sql, params) => cleanup.query(sql, params) });
    const pending = store.trimHeavyResults({
      nowMs: Date.parse("2026-09-30T00:00:00.000Z"),
      heavyResultMaxAgeMs: 86400000,
      heavyResultMaxCompleted: 100000
    });
    await waitForLock(query, pid);
    await owner.query("COMMIT");
    assert.deepEqual(await pending, []);
    const row = (await query("SELECT status,version,result,data FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    assert.equal(row.status, "queued"); assert.equal(Number(row.version), 2);
    assert.equal(row.result.resultRef, `jobs/${id}.json`);
    assert.equal(row.data.version, 2); assert.equal(row.data.status, "queued");
  } finally {
    await rollbackQuietly(owner); owner.release(); cleanup.release();
  }
}

async function verifyTerminalDeletionFence({ pool, query }) {
  const id = "cleanup-delete-concurrency";
  await insertOldTerminalJob(query, id, false);
  const owner = await pool.connect();
  const cleanup = await pool.connect();
  try {
    await moveToQueuedWithoutCommit(owner, id);
    const pid = Number((await cleanup.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
    const store = createPostgresJobStore({
      query,
      withClient: action => action(cleanup),
      getPool: async () => pool,
      ensureSchema: async () => true
    });
    const pending = store.cleanupJobs({
      nowMs: Date.parse("2026-09-30T00:00:00.000Z"),
      maxAgeMs: 86400000,
      maxCompleted: 100000
    });
    await waitForLock(query, pid);
    await owner.query("COMMIT");
    const result = await pending;
    assert.equal(result.ok, true);
    const row = (await query("SELECT status,version,data FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    assert.equal(row.status, "queued"); assert.equal(Number(row.version), 2);
    assert.equal(row.data.version, 2); assert.equal(row.data.status, "queued");
  } finally {
    await rollbackQuietly(owner); owner.release(); cleanup.release();
  }
}

async function insertOldTerminalJob(query, id, heavy) {
  const result = heavy ? { resultRef: `jobs/${id}.json`, resultBytes: 2048 } : {};
  const data = { id, type: "fixture-cleanup", status: "failed", version: 1, result };
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,result,data,version,updated_at,completed_at)
    VALUES($1,'fixture-cleanup','failed','{}'::jsonb,$2::jsonb,$3::jsonb,1,
      '2000-01-01T00:00:00.000Z','2000-01-01T00:00:00.000Z')`,
  [id, JSON.stringify(result), JSON.stringify(data)]);
}

async function moveToQueuedWithoutCommit(client, id) {
  await client.query("BEGIN");
  await client.query("SELECT id FROM wiki_jobs WHERE id=$1 FOR UPDATE", [id]);
  await client.query(`UPDATE wiki_jobs SET status='queued',completed_at=NULL,updated_at=clock_timestamp(),
    version=version+1,data=data || jsonb_build_object('status','queued','version',version+1) WHERE id=$1`, [id]);
}

async function waitForLock(query, pid) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const row = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0];
    if (row?.wait_event_type === "Lock") return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("cleanup statement did not reach the expected row lock");
}

async function rollbackQuietly(client) {
  try { await client.query("ROLLBACK"); } catch {}
}

module.exports = { verifyWikiJobCleanupConcurrency };
