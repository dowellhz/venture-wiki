"use strict";

const assert = require("node:assert/strict");
const { createPostgresLegacyDataAuditStore } = require("../../storage/postgres/legacy-data/postgres-legacy-data-audit-store.js");

async function verifyLegacyJobMigration({ pool, query }) {
  const legacyJob = {
    id: "legacy-job-race",
    type: "ingest-materials",
    status: "queued",
    checkpoint: { stage: "stale-legacy" },
    version: 2
  };
  await query(`INSERT INTO wiki_app_state(key,value,content_hash,updated_at)
    VALUES ('jobs',$1::jsonb,'legacy',clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, content_hash=EXCLUDED.content_hash, updated_at=EXCLUDED.updated_at`,
  [JSON.stringify([legacyJob])]);

  const store = createPostgresLegacyDataAuditStore({
    query,
    withClient: (fn) => pool.connect().then(async (client) => {
      try { return await fn(client); } finally { client.release(); }
    })
  });
  const bundle = await store.readLegacyJobStateBundle();
  assert.equal(bundle.jobs.some((job) => job.id === legacyJob.id), false);

  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,checkpoint,data,version,updated_at)
    VALUES ($1,'wiki-lint-remediation','completed','{}',$2::jsonb,$3::jsonb,9,clock_timestamp())`,
  [legacyJob.id, JSON.stringify({ stage: "authoritative" }), JSON.stringify({
    id: legacyJob.id,
    type: "wiki-lint-remediation",
    status: "completed",
    checkpoint: { stage: "authoritative" },
    version: 9,
    retainedBudget: { used: 3 }
  })]);

  const result = await store.applyLegacyJobStateBackfill({ jobsToUpsert: [legacyJob], clearLegacyJobs: true });
  assert.equal(result.jobsInserted, 0);
  assert.equal(result.authoritativeConflicts, 1);
  const row = (await query("SELECT job_type,status,checkpoint,data,version FROM wiki_jobs WHERE id=$1", [legacyJob.id])).rows[0];
  assert.equal(row.job_type, "wiki-lint-remediation");
  assert.equal(row.status, "completed");
  assert.deepEqual(row.checkpoint, { stage: "authoritative" });
  assert.deepEqual(row.data.retainedBudget, { used: 3 });
  assert.equal(Number(row.version), 9);
  assert.deepEqual((await query("SELECT value FROM wiki_app_state WHERE key='jobs'")).rows[0].value, []);
}

module.exports = { verifyLegacyJobMigration };
