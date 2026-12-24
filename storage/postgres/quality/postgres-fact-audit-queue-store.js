"use strict";
const { lockLintReconciliation } = require("./postgres-lint-reconciliation-guard.js");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { readSemanticReviewFindings } = require("./postgres-semantic-review-findings.js");
const { semanticScopeRevision } = require("../../../quality/wiki-lint-semantic-review-projection.js");
const { FACT_REVIEW_DESIGN_VERSION } = require("../../../quality/wiki-lint-fact-review-contract.js");
const { NAMESPACE } = require("./postgres-fact-audit-store.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresFactAuditQueueStore({ withClient, mapJobRow }) {
  async function enqueueFactAuditJob(entryId, { decideNext, coordinationLease } = {}) {
    if (!entryId || typeof decideNext !== "function") return invalid();
    const key = `fact-audit-chain-v1:${createHash("sha256").update(entryId).digest("hex")}`;
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const coordinator = await lockLintReconciliation(tx, coordinationLease, "fact-audit-reconciliation-v1");
      if (!coordinator.ok) return rollback(coordinator);
      await tx.query("INSERT INTO wiki_app_state (key,value) VALUES ($1,'{}'::jsonb) ON CONFLICT (key) DO NOTHING", [key]);
      const marker = (await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [key])).rows?.[0]?.value;
      if (!marker || (Object.keys(marker).length && (marker.version !== 1 || marker.entryId !== entryId || !marker.headJobId))) return rollback(invalid());
      const previous = marker.headJobId ? (await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 FOR UPDATE", [marker.headJobId])).rows?.[0] : null;
      const rows = (await tx.query(`SELECT candidate_key,data,workflow_outcome FROM wiki_financing_radar_candidates
        WHERE data->>'autoIngestEntryId'=$1 ORDER BY candidate_key LIMIT 2 FOR SHARE`, [entryId])).rows;
      if (rows?.length !== 1 || rows[0].workflow_outcome !== "published" || !rows[0].data.autoIngestTaskId) return rollback(invalid());
      const businessTaskId = rows[0].data.autoIngestTaskId;
      if (marker.headJobId && marker.businessTaskId !== businessTaskId) return rollback(invalid());
      const entry = (await tx.query("SELECT data FROM wiki_entries WHERE id=$1 FOR SHARE", [entryId])).rows?.[0]?.data;
      if (entry?.type !== "公司" || entry.status !== "已发布") return rollback(invalid());
      if (!marker.headJobId) {
        const legacy = await tx.query("SELECT id FROM wiki_jobs WHERE job_type='wiki-lint-fact-audit' AND payload->>'entryId'=$1 LIMIT 1", [entryId]);
        if (legacy.rows?.length) return rollback(invalid());
      }
      const sources = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE", [entry.sourceIds || []])).rows.map(row => row.data);
      if (!sources.length || sources.length !== new Set(entry.sourceIds || []).size) return rollback(invalid());
      const inputRevision = createHash("sha256").update(stableSerialize({ entry, sources })).digest("hex");
      const semanticRevision = semanticScopeRevision(await readSemanticReviewFindings(tx, entryId));
      const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
      const retainedDecision = await resolveRetainedHead(tx, {
        marker, previous, entryId, inputRevision, semanticRevision, coordinationLease
      });
      if (retainedDecision) {
        if (!retainedDecision.ok) return rollback(retainedDecision);
        return retainedDecision;
      }
      let previousJob = previous ? mapJobRow(previous) : null;
      if (previousJob?.status === "completed") {
        const checkpoint = (await tx.query(`SELECT data FROM wiki_pipeline_stage_checkpoints
          WHERE task_id=$1 AND namespace=$2 AND owner_type='entry' AND owner_id=$3
            AND status='completed' AND design_version='1' AND input_revision=data->>'inputRevision' FOR SHARE`,
        [`${NAMESPACE}:${previous.id}`, NAMESPACE, entryId])).rows?.[0]?.data;
        if (checkpoint?.version !== 1 || checkpoint.jobId !== previous.id || checkpoint.entryId !== entryId
          || typeof checkpoint.inputRevision !== "string" || !checkpoint.inputRevision) return rollback(invalid());
        previousJob = { ...previousJob, result: { ...previousJob.result, record: checkpoint } };
      }
      const decision = decideNext({ entryId, businessTaskId, inputRevision, semanticRevision, previousJob, at });
      if (!decision?.ok) return rollback(decision || invalid());
      if (decision.allowed === false) {
        const owned = await lockLintReconciliation(tx, coordinationLease, "fact-audit-reconciliation-v1");
        return owned.ok ? Result.ok({ ...decision, queued: false }) : rollback(owned);
      }
      const job = decision.job;
      if (decision.allowed !== true || !job?.id || job.type !== "wiki-lint-fact-audit" || job.status !== "queued"
        || job.payload?.entryId !== entryId || job.payload?.businessTaskId !== businessTaskId
        || job.payload?.retryOfJobId !== (previous?.id || "")) return rollback(invalid());
      const inserted = await tx.query(`INSERT INTO wiki_jobs (id,job_type,status,payload,checkpoint,data,version,updated_at)
        VALUES ($1,'wiki-lint-fact-audit','queued',$2::jsonb,$3::jsonb,$4::jsonb,0,clock_timestamp())
        ON CONFLICT (id) DO NOTHING RETURNING *`, [job.id, JSON.stringify(job.payload), JSON.stringify(job.checkpoint || {}), JSON.stringify(job)]);
      if (!inserted.rows?.length) return rollback(invalid());
      const saved = await tx.query("UPDATE wiki_app_state SET value=$2::jsonb,updated_at=clock_timestamp() WHERE key=$1 RETURNING key",
        [key, JSON.stringify({ version: 1, entryId, businessTaskId, rootJobId: marker.rootJobId || job.id, headJobId: job.id })]);
      if (!saved.rows?.length) return rollback(invalid());
      const owned = await lockLintReconciliation(tx, coordinationLease, "fact-audit-reconciliation-v1");
      if (!owned.ok) return rollback(owned);
      return Result.ok({ queued: true, allowed: true, job: mapJobRow(inserted.rows[0]) });
    }));
  }
  async function readFactAuditTargets({ afterEntryId = "", limit = 20 } = {}) {
    if (typeof afterEntryId !== "string" || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid fact audit page");
    return withClient(async client => (await client.query(`SELECT DISTINCT entry.id COLLATE "C" AS id FROM wiki_entries entry
      JOIN wiki_financing_radar_candidates candidate ON candidate.data->>'autoIngestEntryId'=entry.id
      WHERE candidate.workflow_outcome='published' AND entry.data->>'type'='公司' AND entry.data->>'status'='已发布'
        AND entry.id COLLATE "C" > $1 COLLATE "C" ORDER BY id LIMIT $2`, [afterEntryId,limit])).rows.map(row => row.id));
  }
  return { enqueueFactAuditJob, readFactAuditTargets };
}
function invalid() { return Result.fail("事实审计候选关联或历史链需要核验，不能重新授予首次尝试", { code: "FACT_AUDIT_HISTORY_REQUIRED" }); }
async function readRetainedFactAuditRecord(tx, { jobId, entryId }) {
  const row = (await tx.query(`SELECT namespace,owner_type,owner_id,status,input_revision,design_version,data
    FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR SHARE`, [`${NAMESPACE}:${jobId}`])).rows?.[0];
  if (!row) return Result.ok({ record: null });
  const record = row.data;
  if (row.namespace !== NAMESPACE || row.owner_type !== "entry" || row.owner_id !== entryId
    || row.status !== "completed" || row.design_version !== "1" || row.input_revision !== record?.inputRevision
    || record?.version !== 1 || record.jobId !== jobId || record.entryId !== entryId
    || typeof record.inputRevision !== "string" || !record.inputRevision) return invalid();
  return Result.ok({ record });
}
function retainedRecordIsCurrent(record, { inputRevision, semanticRevision }) {
  return record.inputRevision === inputRevision && record.reviewDesignVersion === FACT_REVIEW_DESIGN_VERSION
    && (record.semanticRevision || semanticScopeRevision([])) === semanticRevision;
}
async function resolveRetainedHead(tx, {
  marker, previous, entryId, inputRevision, semanticRevision, coordinationLease
}) {
  if (!marker.headJobId || previous) return null;
  const retained = await readRetainedFactAuditRecord(tx, { jobId: marker.headJobId, entryId });
  if (!retained.ok) return retained;
  const current = retained.record && retainedRecordIsCurrent(retained.record, { inputRevision, semanticRevision });
  const reason = current ? "completed" : retained.record ? "retained_result_stale" : "history_retired";
  const owned = await lockLintReconciliation(tx, coordinationLease, "fact-audit-reconciliation-v1");
  if (!owned.ok) return owned;
  return Result.ok({ allowed: false, queued: false, reason,
    retained: true, job: { id: marker.headJobId } });
}
function factAuditRetentionSql() {
  return `(job_type <> 'wiki-lint-fact-audit' OR (
    COALESCE(payload->>'retryDeadline','') ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'
    AND payload->>'retryDeadline' <= $5::text
    AND NOT EXISTS (SELECT 1 FROM wiki_app_state chain
      WHERE chain.key LIKE 'fact-audit-chain-v1:%'
        AND chain.value->>'headJobId'=wiki_jobs.id)))`;
}
module.exports = { createPostgresFactAuditQueueStore, factAuditRetentionSql };
