"use strict";
const { lockLintReconciliation } = require("./postgres-lint-reconciliation-guard.js");
const { lockRemediationDispatchParent, checkRemediationDispatchCandidate } = require("./postgres-remediation-dispatch-guard.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { remediationChainKey, validateRemediationChain, validateRemediationMigrationOrigin } = require("../../../quality/wiki-lint-remediation-chain.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { remediationInputRevision, REMEDIATION_RESULT_NAMESPACE: NAMESPACE } = require("../../../quality/wiki-lint-remediation-queue-policy.js");

function createPostgresRemediationQueueStore({ withClient, mapJobRow }) {
  async function enqueueRemediationJob({ entryId, findingId, targetField } = {}, { decideNext, executionLease, coordinationLease } = {}) {
    if (!all([...[entryId, findingId, targetField].map(value => typeof value === "string" && value.trim()), typeof decideNext === "function"])) return invalid();
    if (executionLease !== undefined && coordinationLease !== undefined) return invalid();
    const key = remediationChainKey({ entryId, findingId, targetField });
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const coordinator = await lockLintReconciliation(tx, coordinationLease, "remediation-reconciliation-v1");
      if (!coordinator.ok) return rollback(coordinator);
      // A permitted parent is never a remediation child. Lock it before marker/head
      // rows so the parent cannot be cancelled or replaced during handoff.
      const dispatch = await lockRemediationDispatchParent(tx, executionLease, { entryId, findingId });
      if (!dispatch.ok) return rollback(dispatch);
      await tx.query("INSERT INTO wiki_app_state (key,value) VALUES ($1,'{}'::jsonb) ON CONFLICT (key) DO NOTHING", [key]);
      let marker = (await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [key])).rows?.[0]?.value;
      if (!marker || (Object.keys(marker).length && !all([
        marker.version === 1, marker.entryId === entryId, marker.findingId === findingId,
        marker.targetField === targetField, Boolean(marker.headJobId)
      ]))) return rollback(invalid());
      if (marker.migratedToField) return rollback(Result.ok({ queued: false, allowed: false, reason: "target_migrated" }));
      const migration = await resolveTargetMigration(tx, { entryId, findingId, targetField, marker });
      if (!migration.ok) return rollback(invalid());
      ({ marker } = migration);
      const { oldMarker, oldKey, migratingTarget } = migration;
      const previous = marker.headJobId ? (await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 FOR UPDATE", [marker.headJobId])).rows?.[0] : null;
      if (hasMissingPreviousJob(marker, previous)) return rollback(invalid());
      const rows = (await tx.query(`SELECT candidate_key,data,workflow_outcome FROM wiki_financing_radar_candidates
        WHERE data->>'autoIngestEntryId'=$1 ORDER BY candidate_key LIMIT 2 FOR UPDATE`, [entryId])).rows;
      if (!all([rows?.length === 1, rows?.[0]?.workflow_outcome === "published", Boolean(rows?.[0]?.data.autoIngestTaskId)])) return rollback(invalid());
      const target = checkRemediationDispatchCandidate(dispatch.parent, rows[0].data);
      if (!target.ok) return rollback(target);
      // Candidate ownership serializes admission across all fields/findings of an entry.
      // Do not lock another job here: its worker may already be waiting for this candidate.
      const busy = (await tx.query(`SELECT * FROM wiki_jobs WHERE job_type='wiki-lint-remediation'
        AND payload->>'entryId'=$1 AND status IN ('queued','running') AND id<>$2 ORDER BY id LIMIT 1`,
      [entryId, marker.headJobId || ""])).rows?.[0];
      if (busy) return rollback(Result.ok({ queued: false, duplicate: true, reason: "entry_busy", job: mapJobRow(busy) }));
      const businessTaskId = rows[0].data.autoIngestTaskId;
      if (marker.headJobId && marker.businessTaskId !== businessTaskId) return rollback(invalid());
      const entry = (await tx.query("SELECT data FROM wiki_entries WHERE id=$1 FOR SHARE", [entryId])).rows?.[0]?.data;
      if (!all([entry?.id === entryId, entry?.type === "公司", entry?.status === "已发布"])) return rollback(invalid());
      const findingRow = (await tx.query("SELECT status,data FROM wiki_lint_findings WHERE id=$1 FOR SHARE", [findingId])).rows?.[0];
      const finding = findingRow?.data;
      if (!all([
        finding?.id === findingId, finding?.targetType === "entry", finding?.targetId === entryId,
        finding?.status === findingRow?.status
      ])) return rollback(invalid());
      const historyValid = await validateRemediationHistory(tx, {
        entryId, findingId, targetField, finding, previous, oldKey, migratingTarget, marker
      });
      if (!historyValid) return rollback(invalid());
      const sources = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE", [entry.sourceIds || []])).rows.map(row => row.data);
      if (sources.length !== new Set(entry.sourceIds || []).size) return rollback(invalid());
      const inputRevision = remediationInputRevision({ entry, finding, sources, targetField });
      const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
      let previousJob = previous ? mapJobRow(previous) : null;
      if (previousJob?.status === "completed") {
        const record = (await tx.query(`SELECT data FROM wiki_pipeline_stage_checkpoints
          WHERE task_id=$1 AND namespace=$2 AND owner_type='entry' AND owner_id=$3
            AND status='completed' AND design_version='1' AND input_revision=data->>'inputRevision' FOR SHARE`,
        [`${NAMESPACE}:${previous.id}`, NAMESPACE, entryId])).rows?.[0]?.data;
        if (!all([
          record?.version === 1, record?.jobId === previous.id, record?.entryId === entryId,
          record?.findingId === findingId, record?.targetField === previousJob.payload.targetField,
          typeof record?.inputRevision === "string", /^[a-f0-9]{64}$/.test(record?.inputRevision || "")
        ])) return rollback(invalid());
        previousJob = { ...previousJob, result: { ...previousJob.result, record } };
      }
      const decision = decideNext({ entryId, finding, targetField, businessTaskId, inputRevision, previousJob,
        chain: marker.headJobId ? marker : null, at });
      if (!decision?.ok) return rollback(decision || invalid());
      if (decision.allowed === false) {
        const coordinator = await lockLintReconciliation(tx, coordinationLease, "remediation-reconciliation-v1");
        if (!coordinator.ok) return rollback(coordinator);
        const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
        if (!stillOwned.ok) return rollback(stillOwned);
        const result = Result.ok({ ...decision, queued: false });
        return migratingTarget ? rollback(result) : result;
      }
      const job = decision.job;
      if (!all([
        decision.allowed === true, Boolean(job?.id), job?.type === "wiki-lint-remediation", job?.status === "queued",
        job?.payload?.entryId === entryId, job?.payload?.findingId === findingId,
        job?.payload?.targetField === targetField, job?.payload?.businessTaskId === businessTaskId,
        job?.payload?.inputRevision === inputRevision, job?.payload?.retryOfJobId === (previous?.id || "")
      ])) return rollback(invalid());
      if (dispatch.parent) job.payload = { ...job.payload, dispatchParentJobId: dispatch.parent.id };
      const targetMigration = migratingTarget ? { from: marker.targetField, to: targetField,
        afterAttempt: marker.attempt, previousHeadJobId: marker.headJobId } : marker.targetMigration;
      const nextMarker = { version: 1, entryId, findingId, targetField, businessTaskId, rootJobId: marker.rootJobId || job.id,
          ...(job.payload.lineageTargetField ? { lineageTargetField: job.payload.lineageTargetField, targetMigration } : {}),
          headJobId: job.id, attempt: job.payload.attempt, retryLimit: job.payload.retryLimit, retryDeadline: job.payload.retryDeadline,
          startedAt: marker.startedAt || at, inputRevision: job.payload.inputRevision, notBefore: job.payload.notBefore };
      if (!validateRemediationChain({ jobId: job.id, payload: job.payload, chain: nextMarker }).ok) return rollback(invalid());
      const inserted = await tx.query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint,data,version,updated_at)
        VALUES ($1,'wiki-lint-remediation','queued',$2::jsonb,$3::jsonb,$4::jsonb,0,clock_timestamp())
        ON CONFLICT (id) DO NOTHING RETURNING *`, [job.id, JSON.stringify(job.payload), JSON.stringify(job.checkpoint || {}), JSON.stringify(job)]);
      if (!inserted.rows?.length) return rollback(invalid());
      const saved = await tx.query("UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp() WHERE key=$1 RETURNING key", [key, JSON.stringify(nextMarker)]);
      if (!saved.rows?.length) return rollback(invalid());
      if (migratingTarget) {
        const retired = await tx.query("UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp() WHERE key=$1 RETURNING key",
          [oldKey, JSON.stringify({ ...oldMarker, migratedToField: targetField, migratedToChainKey: key })]);
        if (!retired.rows?.length) return rollback(invalid());
      }
      const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
      if (!stillOwned.ok) return rollback(stillOwned);
      const coordinated = await lockLintReconciliation(tx, coordinationLease, "remediation-reconciliation-v1");
      if (!coordinated.ok) return rollback(coordinated);
      return Result.ok({ queued: true, allowed: true, job: mapJobRow(inserted.rows[0]) });
    }));
  }
  return { enqueueRemediationJob };
}

async function resolveTargetMigration(tx, { entryId, findingId, targetField, marker }) {
  if (targetField !== "sections.CEO") return { ok: true, marker, oldMarker: undefined, oldKey: undefined, migratingTarget: false };
  const oldKey = remediationChainKey({ entryId, findingId, targetField: "sections.创始团队" });
  const oldMarker = (await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [oldKey])).rows?.[0]?.value;
  if (!marker.headJobId && oldMarker && Object.keys(oldMarker).length) {
    if (!all([
      !oldMarker.migratedToField, !oldMarker.migratedToChainKey, oldMarker.version === 1,
      Boolean(oldMarker.headJobId), oldMarker.entryId === entryId, oldMarker.findingId === findingId,
      oldMarker.targetField === "sections.创始团队"
    ])) return { ok: false };
    return { ok: true, marker: oldMarker, oldMarker, oldKey, migratingTarget: true };
  }
  if (marker.lineageTargetField && !validateRemediationMigrationOrigin(marker, oldMarker).ok) return { ok: false };
  return { ok: true, marker, oldMarker, oldKey, migratingTarget: false };
}

async function validateRemediationHistory(tx, {
  entryId, findingId, targetField, finding, previous, oldKey, migratingTarget, marker
}) {
  if (migratingTarget && finding.category !== "thin_ceo_profile") return false;
  if (finding.category === "thin_ceo_profile" && targetField === "sections.CEO") {
    const history = await tx.query(`SELECT EXISTS (SELECT 1 FROM wiki_app_state WHERE key=$1 AND value <> '{}'::jsonb)
      OR EXISTS (SELECT 1 FROM wiki_jobs WHERE job_type='wiki-lint-remediation' AND payload->>'entryId'=$2
        AND payload->>'findingId'=$3 AND payload->>'targetField'='sections.创始团队')
      OR EXISTS (SELECT 1 FROM wiki_lint_executions WHERE data->>'findingId'=$3 AND data->>'mode'='auto_remediation'
        AND COALESCE(data->>'stage','') <> 'planned' AND data->>'targetField'='sections.创始团队') AS incompatible_history`, [oldKey, entryId, findingId]);
    if (history.rows?.[0]?.incompatible_history !== false && !migratingTarget && !marker.lineageTargetField) return false;
  }
  if (previous) return true;
  const legacy = await tx.query(`SELECT id FROM wiki_jobs WHERE job_type='wiki-lint-remediation'
    AND payload->>'entryId'=$1 AND payload->>'findingId'=$2 AND payload->>'targetField'=$3 LIMIT 1`, [entryId, findingId, targetField]);
  if (legacy.rows?.length) return false;
  const executions = await tx.query(`SELECT id FROM wiki_lint_executions WHERE data->>'findingId'=$1
    AND data->>'mode'='auto_remediation' AND COALESCE(data->>'stage','') <> 'planned'
    AND (COALESCE(data->>'targetField','')='' OR data->>'targetField'=$2) LIMIT 1`, [findingId, targetField]);
  return !executions.rows?.length;
}

function invalid() { return Result.fail("修复任务候选、问题关联或历史链需要核验", { code: "REMEDIATION_HISTORY_REQUIRED" }); }
function all(values) { return values.every(Boolean); }
function hasMissingPreviousJob(marker, previous) { return Boolean(marker.headJobId) && !previous; }
function remediationRetentionSql() {
  return `(job_type <> 'wiki-lint-remediation' OR (
    COALESCE(payload->>'retryDeadline','') ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'
    AND payload->>'retryDeadline' <= $5::text))`;
}
module.exports = { createPostgresRemediationQueueStore, remediationRetentionSql };
