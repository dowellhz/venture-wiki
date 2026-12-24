"use strict";

// Queue writers share this lock; cleanup takes it exclusively before evaluating eligibility.
const LOCK_ID = 1784312901;
async function lockClassificationQueue(client) {
  await client.query("SELECT pg_advisory_xact_lock_shared($1::bigint)", [LOCK_ID]);
}
async function tryLockClassificationCleanup(client) {
  return (await client.query("SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired", [LOCK_ID])).rows?.[0]?.acquired === true;
}
async function lockClassificationMigration(client) {
  await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [LOCK_ID]);
}
function classificationRetentionParams(options) {
  const age = Number(options.classificationRecoveryRetentionMs);
  const duration = Number.isFinite(age) && age > 0 ? age : 30 * 86400000;
  const nowMs = options.now instanceof Date ? options.now.getTime() : Number(options.nowMs);
  return [new Date(nowMs - duration).toISOString(), new Date(nowMs).toISOString()];
}
function classificationRetentionSql() {
  return `(job_type <> 'company-directory-classification' OR (
    $6::boolean AND COALESCE(payload->>'entryId','') <> ''
    AND EXISTS (SELECT 1 FROM wiki_app_state chain
      WHERE chain.key LIKE 'company-classification-chain-v1:%'
        AND chain.value->>'entryId'=wiki_jobs.payload->>'entryId')
    AND NOT EXISTS (SELECT 1 FROM wiki_jobs related
      WHERE related.job_type='company-directory-classification'
        AND related.payload->>'entryId'=wiki_jobs.payload->>'entryId'
        AND (related.status NOT IN ('completed','failed','cancelled')
          OR COALESCE(related.completed_at,related.updated_at,related.started_at) IS NULL
          OR COALESCE(related.completed_at,related.updated_at,related.started_at) >= $4::timestamptz
          OR COALESCE(related.payload->>'retryDeadline','') !~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'
          OR related.payload->>'retryDeadline' > $5::text))
  ))`;
}
module.exports = { lockClassificationMigration, lockClassificationQueue, tryLockClassificationCleanup, classificationRetentionParams, classificationRetentionSql };
