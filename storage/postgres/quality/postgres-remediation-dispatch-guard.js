"use strict";
const { Result } = require("../../../shared/result.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");

async function lockRemediationDispatchParent(client, executionLease, { entryId, findingId }) {
  if (executionLease === undefined) return Result.ok({ parent: null });
  if (!executionLease?.jobId || !executionLease.leaseId) return denied();
  const owned = await lockJobExecutionWithClient(client, executionLease);
  if (!owned.ok) return owned;
  const row = (await client.query("SELECT id,job_type,payload FROM wiki_jobs WHERE id=$1", [executionLease.jobId])).rows?.[0];
  if (!row || !["wiki-lint", "wiki-lint-research", "ingest-materials"].includes(row.job_type)
    || !row.payload || typeof row.payload !== "object" || Array.isArray(row.payload)) return denied();
  if (row.job_type === "wiki-lint-research" && row.payload.findingId !== findingId) return denied();
  if (row.payload.entryId && row.payload.entryId !== entryId) return denied();
  if (row.payload.entryIds !== undefined && (!Array.isArray(row.payload.entryIds)
    || (row.payload.entryIds.length && !row.payload.entryIds.includes(entryId)))) return denied();
  return Result.ok({ parent: row });
}
function checkRemediationDispatchCandidate(parent, candidate) {
  if (parent?.job_type === "ingest-materials" && candidate?.autoIngestJobId !== parent.id) return denied();
  return Result.ok();
}
function denied() { return Result.fail("修复派发父任务身份、租约或目标不匹配", { code: "REMEDIATION_DISPATCH_OWNER_REQUIRED" }); }
module.exports = { lockRemediationDispatchParent, checkRemediationDispatchCandidate };
