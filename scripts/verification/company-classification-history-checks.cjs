"use strict";
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { planClassificationHistory } = require("../../company/company-directory-classification-history-plan.js");
const { decideClassificationRetry } = require("../../company/company-directory-classification-retry-policy.js");

async function verifyCompanyClassificationHistory({ query, withClient }) {
  const store = createPostgresJobStore({ query, withClient });
  const input = { entryId: "adopt-entry", sourceSignature: "adopt-source" };
  const payload = { ...input, attempt: 1, retryLimit: 3, retryDeadline: new Date(Date.now() + 86400000).toISOString() };
  const checkpoint = { companyDirectoryClassification: { result: "original artifact" } };
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint) VALUES
    ('adopt-root','company-directory-classification','failed',$1::jsonb,$2::jsonb)`, [JSON.stringify(payload), JSON.stringify(checkpoint)]);
  const options = { planMigration: planClassificationHistory };
  const preview = await store.inspectClassificationHistory(input, options);
  assert.equal(preview.ok, true);
  const apply = () => store.migrateClassificationHistory(input, { ...options, expectedFingerprint: preview.fingerprint });
  await query("UPDATE wiki_jobs SET version=version+1 WHERE id='adopt-root'");
  assert.equal((await apply()).code, "CLASSIFICATION_HISTORY_MIGRATION_CONFLICT");
  await query("UPDATE wiki_jobs SET version=version-1 WHERE id='adopt-root'");
  const before = (await query("SELECT * FROM wiki_jobs WHERE id='adopt-root'")).rows[0];
  const results = await Promise.all([apply(), apply()]);
  assert.equal(results.filter(item => item.migrated).length, 1);
  assert.equal(results.filter(item => item.duplicate).length, 1);
  assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id='adopt-root'")).rows[0], before);
  const next = await store.enqueueClassificationJob({ id: "must-not-create-new-root", type: "company-directory-classification",
    status: "queued", payload }, { decideRetry: decideClassificationRetry });
  assert.equal(next.job.payload.attempt, 2);
  assert.equal(next.job.payload.retryLimit, 3);
  assert.equal(next.job.payload.retryDeadline, payload.retryDeadline);
  assert.deepEqual(next.job.checkpoint, checkpoint);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE id='must-not-create-new-root'")).rowCount, 0);
}
module.exports = { verifyCompanyClassificationHistory };
