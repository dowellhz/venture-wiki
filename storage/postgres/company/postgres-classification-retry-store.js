const { lockClassificationQueue } = require("./postgres-classification-retention.js");
"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { isDeepStrictEqual } = require("node:util");

function createPostgresClassificationRetryStore({ withClient, mapJobRow }) {
  async function enqueueClassificationRetry(execution, { decideRetry } = {}) {
    if (!execution?.jobId || !execution?.leaseId || typeof decideRetry !== "function") return conflict();
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      await lockClassificationQueue(tx);
      const owned = await lockJobExecutionWithClient(tx, execution);
      if (!owned.ok) return owned;
      const parentRow = (await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 AND job_type='company-directory-classification'", [execution.jobId])).rows?.[0];
      if (!parentRow) return conflict();
      const parent = mapJobRow(parentRow);
      const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
      const decision = decideRetry(parent, at);
      if (!decision?.ok || decision.allowed === false) return decision || conflict();
      if (decision.allowed !== true) return conflict();
      const child = decision.job;
      if (child?.type !== parent.type || child.status !== "queued" || !child.id || child.id === parent.id
        || child.payload?.entryId !== parent.payload?.entryId || child.payload?.retryOfJobId !== parent.id) return conflict();
      const saved = await insertClassificationJob(tx, child, mapJobRow);
      if (!saved.ok) return rollback(saved);
      const stillOwned = await lockJobExecutionWithClient(tx, execution);
      if (!stillOwned.ok) return rollback(stillOwned);
      return saved;
    }));
  }
  return { enqueueClassificationRetry };
}
function conflict() { return Result.fail("分类接续任务身份或入队确认失败", { code: "CLASSIFICATION_RETRY_CONFLICT" }); }
async function insertClassificationJob(tx, child, mapJobRow) {
  const inserted = await tx.query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint,data,version,updated_at)
    VALUES ($1,'company-directory-classification','queued',$2::jsonb,$3::jsonb,$4::jsonb,0,clock_timestamp())
    ON CONFLICT (id) DO NOTHING RETURNING *`, [child.id, JSON.stringify(child.payload),
    JSON.stringify(child.checkpoint || {}), JSON.stringify(child)]);
  const row = inserted.rows?.[0] || (await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 FOR SHARE", [child.id])).rows?.[0];
  if (!row || row.job_type !== child.type || !isDeepStrictEqual(row.payload, child.payload)
    || !isDeepStrictEqual(row.checkpoint?.companyDirectoryClassification,
      child.checkpoint?.companyDirectoryClassification)) return conflict();
  return Result.ok({ allowed: true, queued: Boolean(inserted.rows?.length), duplicate: !inserted.rows?.length,
    job: mapJobRow(row) });
}
module.exports = { createPostgresClassificationRetryStore, insertClassificationJob };
