"use strict";
const { Result } = require("../../../shared/result.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");

// Must run inside the ledger transaction; these locks remain held until it ends.
async function lockIndexBudgetTarget(client, execution) {
  if (!execution?.jobId || !execution?.leaseId) return conflict("索引预算缺少执行租约");
  const owned = await lockJobExecutionWithClient(client, execution);
  if (!owned.ok) return owned;
  const job = (await client.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [execution.jobId])).rows?.[0];
  const entryWork = job?.job_type === "entry-search-index";
  if (!entryWork && job?.job_type !== "material-vector-index") return conflict("不是可确认的索引任务");
  const targetId = entryWork ? job.payload?.entryId : job.payload?.sourceId;
  if (typeof targetId !== "string" || !targetId.trim()) return conflict("索引任务缺少持久化目标");
  const candidates = await readCandidates(client, targetId, entryWork);
  if (candidates.length > 1) return conflict("索引目标关联多个雷达候选");
  const candidate = candidates[0] || null;
  if (candidate && !candidate.data?.autoIngestTaskId) return conflict("雷达候选缺少原业务身份");
  const target = (await client.query(entryWork
    ? "SELECT data FROM wiki_entries WHERE id=$1 FOR SHARE"
    : "SELECT data FROM wiki_sources_core WHERE id=$1 FOR SHARE", [targetId])).rows?.[0]?.data;
  if (!target || target.id !== targetId || (entryWork && target.status !== "已发布")) return conflict("索引目标已删除或不可检索");
  const sourceIds = entryWork ? target.sourceIds : [targetId];
  if (!Array.isArray(sourceIds) || sourceIds.some(id => typeof id !== "string" || !id.trim())) return conflict("索引来源身份不完整");
  const ids = [...new Set(sourceIds)].sort();
  const sources = entryWork ? (await client.query(
    "SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE", [ids]
  )).rows.map(row => row.data) : [target];
  if (sources.length !== ids.length || sources.some(source => !ids.includes(source?.id))) return conflict("索引来源已缺失");
  // A parent/source link may have changed while waiting on candidate or target locks.
  const confirmed = await readCandidates(client, targetId, entryWork);
  if (JSON.stringify(confirmed.map(row => [row.candidate_key, row.data?.autoIngestTaskId]))
    !== JSON.stringify(candidates.map(row => [row.candidate_key, row.data?.autoIngestTaskId]))) return conflict("索引预算归属在等待锁期间变化");
  const stillOwned = await lockJobExecutionWithClient(client, execution);
  if (!stillOwned.ok) return stillOwned;
  return Result.ok({ job, target, sourceIds: ids, sources, candidate,
    targetKind: entryWork ? "entry" : "source", targetId });
}

async function readCandidates(client, targetId, entryWork) {
  // Match the source GIN expressions exactly. Resolve both indexed branches
  // before ordering and locking so LIMIT cannot force a full evidence scan.
  const result = await client.query(entryWork
    ? `SELECT candidate_key, data FROM wiki_financing_radar_candidates
       WHERE data->>'autoIngestEntryId'=$1 ORDER BY candidate_key LIMIT 2 FOR UPDATE`
    : `WITH linked AS MATERIALIZED (
         SELECT candidate_key FROM wiki_financing_radar_candidates
           WHERE data->>'autoIngestEntryId' = ANY(ARRAY(
             SELECT id FROM wiki_entries WHERE COALESCE(data->'sourceIds', '[]'::jsonb) ? $1))
         UNION
         SELECT candidate_key FROM wiki_financing_radar_candidates
           WHERE data->>'autoIngestDraftId' = ANY(ARRAY(
             SELECT id FROM wiki_drafts WHERE COALESCE(data->'sourceIds', '[]'::jsonb) ? $1))
       )
       SELECT c.candidate_key, jsonb_build_object('autoIngestTaskId', c.data->'autoIngestTaskId') AS data
       FROM linked JOIN wiki_financing_radar_candidates c USING (candidate_key)
       ORDER BY c.candidate_key LIMIT 2 FOR UPDATE OF c`, [targetId]);
  return result.rows || [];
}
function conflict(error) {
  return Result.fail(error, { code: "INDEX_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false });
}
module.exports = { lockIndexBudgetTarget };
