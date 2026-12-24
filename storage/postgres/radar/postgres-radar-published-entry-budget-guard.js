"use strict";
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { lockRelationExecution } = require("../content-relation/postgres-relation-execution-guard.js");
const { Result } = require("../../../shared/result.js");
const { checkRemediationExecutionChain } = require("../quality/postgres-remediation-execution-guard.js");

// Caller holds the job execution lock. Candidate and entry locks stay held through ledger access.
async function readRadarPublishedEntryBudgetOwner(client, identity) {
  const jobType = { "classification-job": "company-directory-classification", "fact-audit-job": "wiki-lint-fact-audit",
    "remediation-job": "wiki-lint-remediation", "relation-projection": "ai_relation_extraction_v1", "ceo-recovery-job": "company-ceo-recovery",
    "person-enrichment-job": "person-ceo-enrichment" }[identity.kind];
  if (!jobType) return conflict("发布后预算任务类型不受支持");
  const job = identity.kind === "relation-projection"
    ? await readRelationJob(client, identity.jobId)
    : (await client.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [identity.jobId])).rows?.[0];
  if (identity.kind === "relation-projection" && job?.modelBudgetVersion !== 1) {
    return Result.fail("历史关系模型消耗缺少持久化准入记录，需核对后迁移", { code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false });
  }
  const entryId = identity.kind === "person-enrichment-job" ? job?.payload?.companyId : job?.payload?.entryId;
  if (job?.job_type !== jobType || !entryId || entryId !== identity.entryId) {
    return conflict("发布后预算必须绑定相应类型的持久化任务及其条目身份");
  }
  if (identity.kind === "remediation-job") {
    const chain = await checkRemediationExecutionChain(client, identity.jobId, job.payload);
    if (!chain.ok) return chain;
  }
  const candidates = await client.query(`SELECT candidate_key, data, workflow_outcome
    FROM wiki_financing_radar_candidates WHERE data->>'autoIngestEntryId'=$1
    ORDER BY candidate_key LIMIT 2 FOR UPDATE`, [entryId]);
  if (candidates.rows?.length > 1) return conflict("发布后任务条目关联多个雷达候选，不能推断预算归属");
  const row = candidates.rows?.[0] || null;
  const entryRow = (await client.query(identity.kind === "ceo-recovery-job"
    ? "SELECT data, revision FROM wiki_entries WHERE id=$1 FOR SHARE"
    : "SELECT data FROM wiki_entries WHERE id=$1 FOR SHARE", [entryId])).rows?.[0];
  const entry = entryRow?.data;
  if (!entry || entry.status !== "已发布" || (entry.type !== "公司" && (identity.kind !== "relation-projection" || row))) {
    return conflict("发布后任务条目已删除、类型不符或不再发布");
  }
  if (identity.kind === "ceo-recovery-job" && (job.payload.ceoRecoveryVersion !== 1
    || !Number.isSafeInteger(job.payload.entryRevision) || job.payload.entryRevision < 0
    || !Number.isSafeInteger(Number(entryRow.revision)) || entryRow.revision == null
    || Number(entryRow.revision) !== job.payload.entryRevision)) {
    return Result.fail("CEO 恢复缺少兼容的持久化准入或条目版本已变化", {
      code: "CEO_RECOVERY_INPUT_CHANGED", retryable: false
    });
  }
  if (identity.kind === "remediation-job") {
    const findingId = job.payload.findingId;
    if (typeof findingId !== "string" || !findingId.trim()) return conflict("修复任务缺少持久化问题身份");
    const finding = (await client.query("SELECT status, data FROM wiki_lint_findings WHERE id=$1 FOR SHARE", [findingId])).rows?.[0];
    if (!finding || !["open", "awaiting_review"].includes(finding.status) || finding.data?.status !== finding.status
      || finding.data?.id !== findingId || finding.data.targetType !== "entry" || finding.data.targetId !== entryId) {
      return conflict("修复任务问题已关闭、目标变化或身份不符");
    }
  }
  if (row && (!row.data?.autoIngestTaskId || row.workflow_outcome !== "published")) {
    return conflict("发布后任务候选缺少业务身份或尚未发布");
  }
  return Result.ok({ row, entry, entryId, job });
}

async function lockRadarPublishedEntryBudgetOwner(client, identity) {
  const binding = await readRadarPublishedEntryBudgetOwner(client, identity);
  if (!binding.ok) return binding;
  if (!binding.row || binding.row.candidate_key !== identity.candidateKey
    || binding.row.data.autoIngestTaskId !== identity.taskId) return conflict("发布后任务候选或业务身份已变化");
  return binding;
}

async function readRelationJob(client, jobId) {
  const row = (await client.query(`SELECT owner_type, owner_id, projector_key, data
    FROM content_relation_projection_tasks WHERE id=$1`, [jobId])).rows?.[0];
  return row?.owner_type === "wiki_entry" ? { job_type: row.projector_key, modelBudgetVersion: row.data?.modelBudgetVersion, payload: { entryId: row.owner_id } } : null;
}

function lockPublishedEntryExecution(client, identity) {
  return identity?.kind === "relation-projection"
    ? lockRelationExecution(client, { taskId: identity.jobId, executionId: identity.leaseId },
      { ownerType: "wiki_entry", ownerId: identity.entryId, projectorKey: "ai_relation_extraction_v1" })
    : lockJobExecutionWithClient(client, identity);
}

function conflict(error) {
  return Result.fail(error, { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false });
}

module.exports = { lockRadarPublishedEntryBudgetOwner, readRadarPublishedEntryBudgetOwner, lockPublishedEntryExecution };
