"use strict";
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { decideClassificationRetry } = require("../../company/company-directory-classification-retry-policy.js");

async function verifyCompanyClassificationRetry({ query, withClient }) {
  const checkpoint = { companyDirectoryClassification: { taskId: "business", completedStages: ["classified"] }, unrelated: { omit: true } };
  const payload = { entryId: "entry", attempt: 1, retryLimit: 2 };
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint,lease_id,lease_expires_at)
    VALUES ('classification-retry-parent','company-directory-classification','running',$1::jsonb,$2::jsonb,'owner',clock_timestamp()+interval '1 minute')`,
  [JSON.stringify(payload), JSON.stringify(checkpoint)]);
  let expireAfterInsert = false;
  const store = createPostgresJobStore({ query, withClient: fn => withClient(client => fn({
    query: async (sql, args) => {
      const result = await client.query(sql, args);
      if (expireAfterInsert && sql.includes("INSERT INTO wiki_jobs")) {
        await client.query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id='classification-retry-parent'");
      }
      return result;
    }
  })) });
  const execution = { jobId: "classification-retry-parent", leaseId: "owner" };
  const run = () => store.enqueueClassificationRetry(execution, { decideRetry: decideClassificationRetry });
  expireAfterInsert = true;
  assert.equal((await run()).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE payload->>'retryOfJobId'=$1", [execution.jobId])).rowCount, 0, "insert must roll back");
  expireAfterInsert = false;
  const conflictingId = decideClassificationRetry({ id: execution.jobId, payload, checkpoint },
    new Date().toISOString()).job.id;
  const conflictingPayload = { ...payload, sourceSignature: "stale", retryOfJobId: execution.jobId,
    attempt: 2, retryLimit: 99 };
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint)
    VALUES ($1,'company-directory-classification','completed',$2::jsonb,$3::jsonb)`,
  [conflictingId, JSON.stringify(conflictingPayload), JSON.stringify({ companyDirectoryClassification: { taskId: "other" } })]);
  assert.equal((await run()).code, "CLASSIFICATION_RETRY_CONFLICT");
  assert.deepEqual((await query("SELECT payload,checkpoint,status FROM wiki_jobs WHERE id=$1", [conflictingId])).rows[0], {
    payload: conflictingPayload,
    checkpoint: { companyDirectoryClassification: { taskId: "other" } },
    status: "completed"
  });
  await query("DELETE FROM wiki_jobs WHERE id=$1", [conflictingId]);
  const first = await run();
  assert.equal(first.ok, true, first.error);
  assert.equal(first.job.payload.attempt, 2);
  assert.equal(first.job.payload.retryLimit, 2);
  assert.deepEqual(first.job.checkpoint, { companyDirectoryClassification: checkpoint.companyDirectoryClassification });
  await query("UPDATE wiki_jobs SET status='completed' WHERE id=$1", [first.job.id]);
  const duplicate = await run();
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.job.status, "completed", "must not revive terminal child");
  await query("UPDATE wiki_jobs SET lease_id='new-owner' WHERE id=$1", [execution.jobId]);
  assert.equal((await run()).code, "JOB_EXECUTION_LEASE_LOST");
}
async function verifyCompanyClassificationQueue({ query, withClient }) {
  const store = createPostgresJobStore({ query, withClient });
  const requested = { id: "classification-cycle-root", type: "company-directory-classification", status: "queued",
    payload: { entryId: "cycle-entry", sourceSignature: "source", attempt: 1, retryLimit: 2,
      retryDeadline: new Date(Date.now() + 86400000).toISOString() }, checkpoint: {} };
  const run = () => store.enqueueClassificationJob(requested, { decideRetry: decideClassificationRetry });
  const concurrent = await Promise.all([run(), run()]);
  assert.equal(concurrent.filter(result => result.queued).length, 1);
  assert.equal(concurrent.filter(result => result.duplicate).length, 1);
  const checkpoint = { companyDirectoryClassification: { result: "confirmed" } };
  await query("UPDATE wiki_jobs SET status='failed',checkpoint=$2::jsonb WHERE id=$1", [requested.id, JSON.stringify(checkpoint)]);
  const resumed = await Promise.all([run(), run()]);
  assert.equal(resumed.filter(result => result.queued).length, 1);
  const next = resumed.find(result => result.queued);
  assert.equal(next.job.payload.attempt, 2);
  assert.deepEqual(next.job.checkpoint, checkpoint);
  assert.equal((await run()).job.id, next.job.id);
  await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [next.job.id]);
  assert.equal((await run()).status, "retry_exhausted");
  await query("DELETE FROM wiki_jobs WHERE id=ANY($1::text[])", [[requested.id, next.job.id]]);
  assert.equal((await run()).code, "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED");
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id=$1", [requested.id])).rowCount, 0);
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload) VALUES ('legacy-cycle-job','company-directory-classification','failed',$1::jsonb)`,
    [JSON.stringify({ entryId: "legacy-cycle-entry" })]);
  const legacy = await store.enqueueClassificationJob({ ...requested, id: "legacy-new-root", payload: { ...requested.payload, entryId: "legacy-cycle-entry" } }, { decideRetry: decideClassificationRetry });
  assert.equal(legacy.code, "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED");
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id='legacy-new-root'")).rowCount, 0);
}
async function verifyCompanyClassificationRetention({ query, withClient }) {
  const { lockClassificationQueue } = require("../../storage/postgres/company/postgres-classification-retention.js");
  const { createWikiJobCleanupStore } = require("../../storage/jobs/wiki-job-cleanup-store.js");
  const store = createPostgresJobStore({ query, withClient });
  const root = { id: "retention-root", type: "company-directory-classification", status: "queued", payload: {
    entryId: "retention-entry", sourceSignature: "s", attempt: 1, retryLimit: 3,
    retryDeadline: new Date(Date.now() - 86400000).toISOString() }, checkpoint: { companyDirectoryClassification: { result: "retained" } } };
  assert.equal((await store.enqueueClassificationJob(root, { decideRetry: decideClassificationRetry })).ok, true);
  await query("UPDATE wiki_jobs SET status='failed',completed_at=clock_timestamp()-interval '40 days',updated_at=clock_timestamp()-interval '40 days' WHERE id=$1", [root.id]);
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload) VALUES ('retention-child','company-directory-classification','queued',$1::jsonb)`,
    [JSON.stringify({ ...root.payload, retryOfJobId: root.id, attempt: 2 })]);
  const options = { nowMs: Date.now(), maxCompleted: 0, maxAgeMs: 1, staleRunningMs: 0 };
  const exists = async () => (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [root.id])).rows[0];
  await store.cleanupJobs(options);
  assert.deepEqual((await exists()).checkpoint, root.checkpoint, "active child protects old root artifact");
  await query("UPDATE wiki_jobs SET status='failed',completed_at=clock_timestamp() WHERE id='retention-child'");
  await store.cleanupJobs(options);
  assert.ok(await exists(), "recent terminal child protects complete chain despite maxCompleted=0");
  await query("UPDATE wiki_jobs SET completed_at=clock_timestamp()-interval '40 days',updated_at=clock_timestamp()-interval '40 days' WHERE id='retention-child'");
  await withClient(async blocker => {
    await blocker.query("BEGIN");
    try {
      await lockClassificationQueue(blocker);
      await store.cleanupJobs(options);
      assert.ok(await exists(), "concurrent queue transaction prevents classification deletion");
    } finally { await blocker.query("ROLLBACK"); }
  });
  const preview = await createWikiJobCleanupStore({ query }).readCleanupPreview(options);
  const deleted = await store.cleanupJobs(options);
  assert.equal(deleted.removedJobs, preview.terminal.jobs);
  assert.equal(await exists(), undefined, "expired inactive chain can be removed after independent retention");
  assert.equal((await store.enqueueClassificationJob(root, { decideRetry: decideClassificationRetry })).code, "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED");
}
module.exports = { verifyCompanyClassificationRetry, verifyCompanyClassificationQueue, verifyCompanyClassificationRetention };
