"use strict";
const { Result } = require("../../../shared/result.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { lockSourceLinkWritesWithClient, lockSourceIdsWithClient } = require("../postgres-source-link-query.js");
const { readRadarPublishedEntryBudgetOwner } = require("../radar/postgres-radar-published-entry-budget-guard.js");
const { lockLintRemediationFinding, saveLintRemediationOutcome } = require("./postgres-lint-remediation-outcome.js");
const { remediationInputRevision, REMEDIATION_RESULT_NAMESPACE: NS } = require("../../../quality/wiki-lint-remediation-queue-policy.js");
const { pickPatchableEntryState } = require("../../../quality/wiki-lint-patch-applier.js");
const { checkRemediationExecutionChain } = require("./postgres-remediation-execution-guard.js");

function createPostgresRemediationResultStore({ withClient, prepareEntryForStorage, upsertEntryWithClient, retentionMs = 30 * 86400000 }) {
  if (!Number.isSafeInteger(retentionMs) || retentionMs <= 0) throw new TypeError("Remediation result retention must be positive");
  async function readRemediationSnapshot({ entryId, findingId } = {}) {
    return withClient(async client => (await client.query(`SELECT entry.data AS entry, finding.data AS finding,
      COALESCE((SELECT jsonb_agg(source.data ORDER BY source.id) FROM wiki_sources_core source
        WHERE source.id IN (SELECT jsonb_array_elements_text(COALESCE(entry.data->'sourceIds','[]'::jsonb)))),'[]'::jsonb) AS sources
      FROM wiki_entries entry JOIN wiki_lint_findings finding ON finding.id=$2
      WHERE entry.id=$1 AND finding.data->>'targetType'='entry' AND finding.data->>'targetId'=entry.id
        AND finding.status=finding.data->>'status'`, [entryId, findingId])).rows?.[0] || null);
  }
  async function readRemediationResult(jobId) {
    return withClient(async client => {
      const row = (await client.query(`SELECT namespace,owner_type,owner_id,status,design_version,input_revision,data
        FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1`, [`${NS}:${jobId}`])).rows?.[0];
      if (!row) return null;
      if (row.namespace !== NS || row.owner_type !== "entry" || row.status !== "completed" || row.design_version !== "1"
        || row.data?.jobId !== jobId || row.owner_id !== row.data?.entryId || row.input_revision !== row.data?.inputRevision) {
        throw Object.assign(new Error("修复完成记录元数据不一致"), { code: "REMEDIATION_RESULT_CONFLICT" });
      }
      return row.data;
    });
  }
  async function persistRemediationResult({ jobId, executionLease, expectedSnapshot, targetField, entry, finding, execution, entryChanged = false, outcome } = {}) {
    const entryId = expectedSnapshot?.entry?.id;
    const findingId = expectedSnapshot?.finding?.id;
    if (!jobId || executionLease?.jobId !== jobId || !executionLease.leaseId || !entryId || !findingId || !targetField
      || entry?.id !== entryId || entry.type !== "公司" || entry.status !== "已发布"
      || stableSerialize(entry.sourceIds || []) !== stableSerialize(expectedSnapshot.entry.sourceIds || [])
      || finding?.id !== findingId || finding.targetType !== "entry" || finding.targetId !== entryId
      || execution?.findingId !== findingId || execution.targetId !== entryId || execution.targetField !== targetField
      || typeof outcome?.ok !== "boolean" || !Array.isArray(expectedSnapshot.sources)
      || Buffer.byteLength(JSON.stringify({ finding, execution, outcome }), "utf8") > 1048576) return conflict();
    if (entryChanged && (typeof prepareEntryForStorage !== "function" || typeof upsertEntryWithClient !== "function")) return conflict();
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const owned = await lockJobExecutionWithClient(tx, executionLease);
      if (!owned.ok) return owned;
      const job = (await tx.query("SELECT job_type,payload,clock_timestamp() AS now FROM wiki_jobs WHERE id=$1", [jobId])).rows?.[0];
      const deadline = Date.parse(job?.payload?.retryDeadline || "");
      if (job?.job_type !== "wiki-lint-remediation" || job.payload.entryId !== entryId
        || job.payload.findingId !== findingId || job.payload.targetField !== targetField || !Number.isFinite(deadline)) return conflict();
      const chain = await checkRemediationExecutionChain(tx, jobId, job.payload);
      if (!chain.ok) return chain;
      const requestRevision = remediationInputRevision({ ...expectedSnapshot, targetField });
      if (job.payload.inputRevision !== requestRevision) return conflict("修复任务输入绑定不符", "REMEDIATION_INPUT_CONFLICT");
      const key = `${NS}:${jobId}`;
      const existingRow = (await tx.query(`SELECT data,namespace,owner_type,owner_id,status,design_version,input_revision
        FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE`, [key])).rows?.[0];
      const existing = existingRow?.data;
      if (existingRow) {
        if (!existing || existingRow.namespace !== NS || existingRow.owner_type !== "entry" || existingRow.owner_id !== entryId
          || existingRow.status !== "completed" || existingRow.design_version !== "1" || existingRow.input_revision !== existing.inputRevision) return conflict();
        if (existing.version !== 1 || existing.jobId !== jobId || existing.entryId !== entryId || existing.findingId !== findingId
          || existing.targetField !== targetField || existing.requestRevision !== remediationInputRevision({ ...expectedSnapshot, targetField })
          || stableSerialize(existing.execution) !== stableSerialize(execution) || stableSerialize(existing.outcome) !== stableSerialize(outcome)) {
          return conflict("完成的修复结果不能被覆盖", "REMEDIATION_RESULT_CONFLICT");
        }
        const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
        if (!stillOwned.ok) return stillOwned;
        const currentChain = await checkRemediationExecutionChain(tx, jobId, job.payload);
        return currentChain.ok ? Result.ok({ duplicate: true, record: existing }) : currentChain;
      }
      if (deadline <= new Date(job.now).getTime()) return conflict("修复任务时限已耗尽", "REMEDIATION_DEADLINE_EXCEEDED");
      // Lock global source-link writes before entry/finding rows, as in the manual patch writer.
      await lockSourceLinkWritesWithClient(tx);
      await lockSourceIdsWithClient(tx, expectedSnapshot.entry.sourceIds || []);
      const owner = await readRadarPublishedEntryBudgetOwner(tx, { ...executionLease, kind: "remediation-job", entryId });
      if (!owner.ok) return owner;
      if (!owner.row || owner.row.data.autoIngestTaskId !== job.payload.businessTaskId) return conflict();
      const current = (await tx.query("SELECT data FROM wiki_entries WHERE id=$1 FOR UPDATE", [entryId])).rows?.[0]?.data;
      const locked = await lockLintRemediationFinding(tx, expectedSnapshot.finding, entryId);
      if (!locked.ok) return locked;
      const sources = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE",
        [current?.sourceIds || []])).rows.map(row => row.data);
      if (!current || requestRevision !== remediationInputRevision({ entry: current, finding: expectedSnapshot.finding, sources, targetField })) {
        return conflict("修复生成输入已经变化", "REMEDIATION_INPUT_CONFLICT");
      }
      if (entryChanged) {
        const prepared = await prepareEntryForStorage(entry);
        await upsertEntryWithClient(tx, prepared.entry);
      }
      const savedOutcome = await saveLintRemediationOutcome(tx, { finding, execution }, expectedSnapshot.finding);
      if (!savedOutcome.ok) return rollback(savedOutcome);
      const savedEntry = (await tx.query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows?.[0]?.data;
      if (!savedEntry) return rollback(conflict());
      if (entryChanged && stableSerialize(pickPatchableEntryState(savedEntry)) !== stableSerialize(pickPatchableEntryState(entry))) {
        return rollback(conflict("修复正文保存未确认", "REMEDIATION_WRITE_UNCERTAIN"));
      }
      const inputRevision = remediationInputRevision({ entry: savedEntry, finding, sources, targetField });
      const record = { version: 1, jobId, entryId, findingId, targetField, requestRevision, inputRevision, execution, outcome };
      const saved = await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints
        (task_id,namespace,owner_type,owner_id,status,input_revision,design_version,data,expires_at)
        VALUES ($1,$2,'entry',$3,'completed',$4,'1',$5::jsonb,clock_timestamp()+($6::bigint * interval '1 millisecond'))
        ON CONFLICT (task_id) DO NOTHING RETURNING task_id`, [key,NS,entryId,inputRevision,JSON.stringify(record),retentionMs]);
      if (!saved.rows?.length) return rollback(conflict("修复完成记录保存未确认", "REMEDIATION_RESULT_CONFLICT"));
      const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
      if (!stillOwned.ok) return rollback(stillOwned);
      const currentChain = await checkRemediationExecutionChain(tx, jobId, job.payload);
      if (!currentChain.ok) return rollback(currentChain);
      const inTime = await tx.query("SELECT clock_timestamp() < to_timestamp($1::double precision / 1000) AS valid", [deadline]);
      if (!inTime.rows?.[0]?.valid) return rollback(conflict("修复任务时限已耗尽", "REMEDIATION_DEADLINE_EXCEEDED"));
      return Result.ok({ record, duplicate: false });
    }));
  }
  return { readRemediationSnapshot, readRemediationResult, persistRemediationResult };
}
function conflict(error = "修复任务身份或结果不符", code = "REMEDIATION_EXECUTION_CONFLICT") { return Result.fail(error, { code, retryable: false }); }
module.exports = { createPostgresRemediationResultStore };
