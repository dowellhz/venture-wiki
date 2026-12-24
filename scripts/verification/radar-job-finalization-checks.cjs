"use strict";
const assert = require("node:assert/strict");
const { finalizeJobWithClient, upsertJobWithClient, createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");

async function verifyJobFinalization({ pool, query, seed }) {
  for (const [name, write] of [["finalize", finalizeJobWithClient], ["upsert", upsertJobWithClient]]) {
    const id = `expired-${name}`;
    await seed(id);
    await query("UPDATE wiki_jobs SET status='running', lease_id='owner', lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1", [id]);
    const before = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    const blocker = await pool.connect();
    const writer = await pool.connect();
    let pending;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM wiki_jobs WHERE id=$1 FOR UPDATE", [id]);
      const pid = (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      pending = write(writer, { id, type: "ingest-materials", status: "completed", leaseId: "owner", version: 1,
        result: { late: true }, checkpoint: { draftId: "must-not-overwrite" } }, { expectedVersion: 1 });
      let waiting = false;
      for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
        waiting = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
        if (!waiting) await query("SELECT pg_sleep(0.02)");
      }
      assert.equal(waiting, true, "must observe the write waiting for a real row lock");
      await query("SELECT pg_sleep(2.1)");
      await blocker.query("COMMIT");
      assert.equal((await pending).rowCount, 0);
      assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0], before);
    } finally {
      await blocker.query("ROLLBACK");
      if (pending) await pending.catch(() => {});
      blocker.release(); writer.release();
    }
  }
  const store = createPostgresJobStore({ query, getPool: async () => pool, ensureSchema: async () => {} });
  await seed("valid-finalize");
  await query("UPDATE wiki_jobs SET status='running', lease_id='live', lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id='valid-finalize'");
  const completed = await store.finalizeJob({
    id: "valid-finalize",
    type: "ingest-materials",
    leaseId: "live",
    status: "completed",
    result: { draftId: "best" }
  });
  assert.equal(completed.status, "completed");
  assert.equal(completed.conflict, undefined);
  assert.equal(completed.checkpoint.draftId, "draft-valid-finalize");
  const before = (await query("SELECT * FROM wiki_jobs WHERE id='valid-finalize'")).rows[0];
  for (const leaseId of ["live", ""]) {
    assert.equal((await store.finalizeJob({
      id: "valid-finalize",
      type: "ingest-materials",
      leaseId,
      status: "completed",
      result: { draftId: "late" }
    })).conflict, true);
  }
  assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id='valid-finalize'")).rows[0], before);
  assert.equal((await store.finalizeJob({
    id: "missing-finalize",
    type: "ingest-materials",
    leaseId: "deleted",
    status: "completed"
  })).conflict, true);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id='missing-finalize'")).rowCount, 0);
}
module.exports = { verifyJobFinalization };
