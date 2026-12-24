"use strict";
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");

async function verifyJobLeaseClocks({ pool, query, seed }) {
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  const store = createPostgresJobStore({ query, withClient, getPool: async () => pool, ensureSchema: async () => {} });
  const future = Date.parse("2100-01-01");
  await seed("clock-claim");
  const claims = await Promise.all(Array.from({ length: 8 }, (_, i) => store.claimJob("clock-claim", {
    leaseId: `owner-${i}`, leaseDurationMs: 60000, nowMs: future
  })));
  assert.equal(claims.filter(Boolean).length, 1);
  const claimed = claims.find(Boolean);
  const row = (await query(`SELECT *, lease_expires_at > clock_timestamp()+interval '45 seconds'
    AND lease_expires_at < clock_timestamp()+interval '65 seconds' AS bounded FROM wiki_jobs WHERE id='clock-claim'`)).rows[0];
  assert.equal(row.bounded, true);
  assert.equal(Date.parse(row.data.leaseExpiresAt), new Date(row.lease_expires_at).getTime());
  assert.equal(await store.claimJob("clock-claim", { leaseId: "thief", nowMs: future }), null);
  assert.equal(await store.claimJob("clock-claim", { leaseId: claimed.leaseId }), null);
  assert.equal(await store.requeueJob("clock-claim", { updatedAt: "2100-01-01" }), null);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id='clock-claim'");
  assert.equal(await store.claimJob("clock-claim", { leaseId: claimed.leaseId }), null);
  const queued = await store.requeueJob("clock-claim", { updatedAt: "2000-01-01", shutdownAt: "2100-01-01" });
  assert.equal(queued.status, "queued");
  assert.equal(queued.checkpoint.draftId, "draft-clock-claim");
  assert.equal((await query(`SELECT updated_at BETWEEN clock_timestamp()-interval '10 seconds' AND clock_timestamp()
    AND shutdown_at=updated_at AS current FROM wiki_jobs WHERE id='clock-claim'`)).rows[0].current, true);

  await seed("delayed-claim");
  const blocker = await pool.connect();
  const writer = await pool.connect();
  let pending;
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM wiki_jobs WHERE id='delayed-claim' FOR UPDATE");
    const pid = (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const waitingStore = createPostgresJobStore({ query, withClient: fn => fn(writer), getPool: async () => writer, ensureSchema: async () => {} });
    pending = waitingStore.claimJob("delayed-claim", { leaseId: "after-wait", leaseDurationMs: 2000, nowMs: Date.parse("2000-01-01") });
    let waiting = false;
    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
      waiting = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
      if (!waiting) await query("SELECT pg_sleep(0.02)");
    }
    assert.equal(waiting, true);
    await query("SELECT pg_sleep(2.1)");
    await blocker.query("COMMIT");
    assert.equal((await pending).leaseId, "after-wait");
    assert.equal((await query(`SELECT lease_expires_at > clock_timestamp()+interval '1 second' AS live
      FROM wiki_jobs WHERE id='delayed-claim'`)).rows[0].live, true);
  } finally {
    await blocker.query("ROLLBACK");
    if (pending) await pending.catch(() => {});
    blocker.release(); writer.release();
  }

  await seed("cleanup-clock");
  await query(`UPDATE wiki_jobs SET status='running', heartbeat_at=clock_timestamp()-interval '1 hour',
    updated_at=clock_timestamp()-interval '1 hour', lease_id='cleanup-owner',
    lease_expires_at=clock_timestamp()+interval '1 hour' WHERE id='cleanup-clock'`);
  const cleanupOptions = { staleRunningMs: 1000, maxAgeMs: 200 * 365 * 86400000,
    maxCompleted: 100000, protectedIndustryFailures: 100000 };
  await store.cleanupJobs({ ...cleanupOptions, nowMs: future });
  assert.equal((await query("SELECT status FROM wiki_jobs WHERE id='cleanup-clock'")).rows[0].status, "running");
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id='cleanup-clock'");
  await store.cleanupJobs({ ...cleanupOptions, nowMs: Date.parse("2000-01-01") });
  assert.equal((await query("SELECT status FROM wiki_jobs WHERE id='cleanup-clock'")).rows[0].status, "failed");

  await seed("type-immutable");
  const changedType = await store.upsertJob({ id: "type-immutable", type: "wiki-lint-remediation",
    status: "queued", version: 1 });
  assert.equal(changedType.conflict, true);
  assert.equal((await query("SELECT job_type FROM wiki_jobs WHERE id='type-immutable'")).rows[0].job_type, "ingest-materials");

  await seed("claim-identity");
  const expected = { expectedVersion: 1, leaseId: "identity-owner", leaseDurationMs: 60000 };
  assert.equal(await store.claimJob("claim-identity", { ...expected,
    expectedType: "wiki-lint-remediation", expectedPayload: {} }), null);
  assert.equal(await store.claimJob("claim-identity", { ...expected,
    expectedType: "ingest-materials", expectedPayload: { changed: true } }), null);
  assert.equal((await query("SELECT status,version FROM wiki_jobs WHERE id='claim-identity'")).rows[0].status, "queued");
  const identityClaim = await store.claimJob("claim-identity", { ...expected,
    expectedType: "ingest-materials", expectedPayload: {} });
  assert.equal(identityClaim.type, "ingest-materials");
  assert.equal(identityClaim.version, 2);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id='claim-identity'");
  assert.equal(await store.requeueJob("claim-identity", { expectedVersion: 2,
    expectedType: "wiki-lint-remediation", expectedPayload: {} }), null);
  assert.equal(await store.requeueJob("claim-identity", { expectedVersion: 2,
    expectedType: "ingest-materials", expectedPayload: { changed: true } }), null);
  const identityQueued = await store.requeueJob("claim-identity", { expectedVersion: 2,
    expectedType: "ingest-materials", expectedPayload: {} });
  assert.equal(identityQueued.status, "queued");
}
module.exports = { verifyJobLeaseClocks };
