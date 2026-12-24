"use strict";
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");

async function verifyJobRenewal({ pool, query, withClient, seed }) {
  const store = createPostgresJobStore({ query, withClient, getPool: async () => pool, ensureSchema: async () => {} });
  const options = { leaseDurationMs: 60000 };
  let job = { id: "renewal-clock", type: "ingest-materials", status: "running", leaseId: "owner",
    updatedAt: "2100-01-01", heartbeatAt: "2000-01-01", leaseExpiresAt: "2100-01-01", checkpoint: { draftId: "retained" } };
  job = await store.upsertJob(job, options);
  assert.equal(job.conflict, undefined);
  for (const date of ["2000-01-01", "2100-01-01"]) {
    job = await store.upsertJob({ ...job, updatedAt: date, heartbeatAt: date, leaseExpiresAt: date }, options);
    assert.equal(job.conflict, undefined);
    const row = (await query(`SELECT data, lease_expires_at, lease_expires_at BETWEEN
      clock_timestamp()+interval '45 seconds' AND clock_timestamp()+interval '65 seconds' AS bounded,
      heartbeat_at BETWEEN clock_timestamp()-interval '10 seconds' AND clock_timestamp() AS recent
      FROM wiki_jobs WHERE id=$1`, [job.id])).rows[0];
    assert.equal(row.bounded && row.recent, true);
    assert.equal(Date.parse(row.data.leaseExpiresAt), new Date(row.lease_expires_at).getTime());
    assert.equal(row.data.checkpoint.draftId, "retained");
  }
  await query(`UPDATE wiki_jobs SET checkpoint=$2::jsonb,progress=$3::jsonb,result=$4::jsonb,
    version=version+1,data=data||jsonb_build_object('version',version+1,'checkpoint',$2::jsonb)
    WHERE id=$1`, [job.id, JSON.stringify({ specializedArtifact: "retained" }),
    JSON.stringify({ stage: "specialized" }), JSON.stringify({ receipt: "retained" })]);
  const authoritative = await store.findJob(job.id);
  const staleMetadata = { ...authoritative, checkpoint: { stale: true }, progress: { stage: "stale" },
    result: { receipt: "stale" } };
  job = await store.upsertJob(staleMetadata, { ...options, persistenceKind: "heartbeat" });
  assert.deepEqual(job.checkpoint, { specializedArtifact: "retained" });
  assert.deepEqual(job.progress, { stage: "specialized" });
  assert.deepEqual(job.result, { receipt: "retained" });
  job = await store.upsertJob({ ...staleMetadata, version: job.version,
    shutdownAt: new Date().toISOString(), shutdownReason: "SIGTERM" },
  { ...options, persistenceKind: "shutdown" });
  assert.deepEqual(job.checkpoint, { specializedArtifact: "retained" });
  assert.deepEqual(job.progress, { stage: "specialized" });
  assert.deepEqual(job.result, { receipt: "retained" });
  const competing = await Promise.all(Array.from({ length: 8 }, (_, i) => store.upsertJob({
    ...job, checkpoint: { ...job.checkpoint, winningWrite: i }
  }, options)));
  assert.equal(competing.filter(result => !result.conflict).length, 1);
  job = competing.find(result => !result.conflict);
  assert.equal((await store.upsertJob({ ...job, leaseId: "obsolete" }, options)).conflict, true);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [job.id]);
  const before = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [job.id])).rows[0];
  assert.equal((await store.upsertJob(job, options)).conflict, true);
  assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id=$1", [job.id])).rows[0], before);
  await query("DELETE FROM wiki_jobs WHERE id=$1", [job.id]);
  assert.equal((await store.upsertJob(job, options)).conflict, true);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id=$1", [job.id])).rowCount, 0);

  await seed("renewal-wait");
  await query("UPDATE wiki_jobs SET status='running', lease_id='owner', lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id='renewal-wait'");
  const blocker = await pool.connect();
  const writer = await pool.connect();
  let pending;
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM wiki_jobs WHERE id='renewal-wait' FOR UPDATE");
    const pid = (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const waitingStore = createPostgresJobStore({ query, getPool: async () => pool, withClient: fn => fn(writer), ensureSchema: async () => {} });
    pending = waitingStore.upsertJob({ ...job, id: "renewal-wait", version: 1 }, { leaseDurationMs: 2000 });
    let waiting = false;
    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
      waiting = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
      if (!waiting) await query("SELECT pg_sleep(0.02)");
    }
    assert.equal(waiting, true);
    await query("SELECT pg_sleep(2.1)");
    await blocker.query("COMMIT");
    assert.equal((await pending).conflict, undefined);
    assert.equal((await query(`SELECT lease_expires_at > clock_timestamp()+interval '1 second' AS live
      FROM wiki_jobs WHERE id='renewal-wait'`)).rows[0].live, true);
  } finally {
    await blocker.query("ROLLBACK");
    if (pending) await pending.catch(() => {});
    blocker.release(); writer.release();
  }
}
module.exports = { verifyJobRenewal };
