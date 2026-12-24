"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { createPostgresTaskArtifactRepository } = require("../task-artifacts/postgres-task-artifact-repository.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { validateModelBudgetCheckpoint } = require("../../../ai/model-call-budget-service.js");
const { radarScanTaskId } = require("../../../shared/radar-scan-identity.js");
const PUBLISHED_JOB_TYPES = Object.freeze({
  "classification-job": "company-directory-classification",
  "fact-audit-job": "wiki-lint-fact-audit",
  "remediation-job": "wiki-lint-remediation",
  "relation-projection": "ai_relation_extraction_v1",
  "ceo-recovery-job": "company-ceo-recovery",
  "person-enrichment-job": "person-ceo-enrichment"
});

function createPostgresRadarLateArtifactStore({ query, withClient, artifactLimits }) {
  const artifacts = createPostgresTaskArtifactRepository({ limits: artifactLimits,
    withOwnedTask: async () => failure("Active execution is required for ordinary artifact access") });

  async function writeLateRadarModelArtifact(execution, value, options = {}) {
    const valid = validateWrite(execution, options);
    if (!valid.ok) return valid;
    const prepared = artifacts.prepareArtifact(execution.taskId, value, options.requestKey);
    if (!prepared.ok) return prepared;
    try {
      return await withClient(client => withTransaction(client, async (tx, { rollback }) => {
        await tx.query("SET LOCAL lock_timeout = '2s'");
        await tx.query("SET LOCAL statement_timeout = '10s'");
        const receiptIdentity = lateReceiptIdentity(execution);
        if (execution.kind === "candidate-work") await ensureExpiredCandidateReceipt(tx, execution, receiptIdentity);
        if (execution.kind === "relation-projection") await ensureExpiredRelationReceipt(tx, execution, receiptIdentity);
        if (execution.kind === "scan-job" || (PUBLISHED_JOB_TYPES[execution.kind] && execution.kind !== "relation-projection")) {
          await ensureExpiredJobReceipt(tx, execution, receiptIdentity);
        }
        const receipt = (await tx.query(`SELECT job_id,lease_id,job_type,terminal_status,task_id,candidate_key,attempt_id,entry_id
          FROM wiki_job_execution_receipts WHERE job_id=$1 AND lease_id=$2 FOR UPDATE`,
        [receiptIdentity.jobId, execution.leaseId])).rows?.[0];
        if (!validReceipt(receipt, execution, receiptIdentity)
          || !validReceiptBudgetBinding(receipt, receiptIdentity)
          || receipt.entry_id !== receiptIdentity.entryId
          || receipt.attempt_id !== receiptIdentity.attemptId) {
          return rollback(failure("Late artifact execution receipt does not match the original radar task", "RADAR_LATE_ARTIFACT_IDENTITY_CONFLICT"));
        }
        const ledgerKey = `${RADAR_MODEL_BUDGET_NAMESPACE}:${execution.taskId}`;
        const ledger = (await tx.query(`SELECT namespace,owner_type,owner_id,data,revision,
          floor(extract(epoch from clock_timestamp())*1000)::bigint AS now_ms
          FROM wiki_pipeline_stage_checkpoints
          WHERE task_id=$1 FOR UPDATE`, [ledgerKey])).rows?.[0];
        const budgetOwner = lateBudgetOwner(execution);
        if (!ledger || ledger.namespace !== RADAR_MODEL_BUDGET_NAMESPACE || ledger.owner_type !== budgetOwner.ownerType
          || ledger.owner_id !== budgetOwner.ownerId || ledger.data?.taskId !== execution.taskId
          || ledger.data?.kind === "retired-model-budget") {
          return rollback(failure("Late artifact original budget owner is unavailable or retired", "RADAR_LATE_ARTIFACT_OWNER_CONFLICT"));
        }
        if (receipt.task_id === "" && receipt.candidate_key === "") {
          const upgraded = await tx.query(`UPDATE wiki_job_execution_receipts
            SET task_id=$3,candidate_key=$4
            WHERE job_id=$1 AND lease_id=$2 AND task_id='' AND candidate_key=''
            RETURNING job_id`, [receiptIdentity.jobId, execution.leaseId,
            receiptIdentity.receiptTaskId, receiptIdentity.receiptCandidateKey]);
          if (upgraded.rows?.length !== 1) {
            return rollback(failure("Late artifact execution receipt budget identity update was not confirmed", "RADAR_LATE_ARTIFACT_IDENTITY_CONFLICT"));
          }
        }
        const budgetSettlement = settleLateBudget(ledger, execution, options);
        if (!budgetSettlement.ok) return rollback(budgetSettlement);
        if (!budgetSettlement.duplicate) {
          const settled = await tx.query(`UPDATE wiki_pipeline_stage_checkpoints
            SET data=$2::jsonb,revision=revision+1,updated_at=clock_timestamp()
            WHERE task_id=$1 AND revision=$3 RETURNING revision`,
          [ledgerKey, JSON.stringify(budgetSettlement.checkpoint), Number(ledger.revision)]);
          if (settled.rows?.length !== 1) {
            return rollback(failure("Late artifact budget settlement was not confirmed", "RADAR_LATE_ARTIFACT_BUDGET_CONFLICT"));
          }
        }
        const saved = await artifacts.writeWithClient(tx, prepared);
        if (!saved.ok) return rollback(saved);
        const metadata = normalizeMetadata(options.metadata);
        const inserted = await tx.query(`INSERT INTO wiki_late_task_artifacts(
          task_id,request_key,job_id,lease_id,candidate_key,artifact_kind,input_revision,budget_request_revision,
          reservation_id,digest,byte_size,metadata
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
        ON CONFLICT(task_id,request_key) DO NOTHING RETURNING task_id`, [
          execution.taskId, options.requestKey, receiptIdentity.jobId, execution.leaseId,
          receiptIdentity.artifactCandidateKey, options.artifactKind, options.inputRevision, options.budgetRequestRevision,
          options.reservationId, saved.reference.digest, saved.reference.bytes,
          JSON.stringify(metadata)
        ]);
        if (inserted.rows?.length) return Result.ok({ reference: saved.reference, duplicate: false, retained: true,
          budgetSettlement: budgetObservation(budgetSettlement) });
        const existing = (await tx.query(`SELECT job_id,lease_id,candidate_key,artifact_kind,input_revision,budget_request_revision,
          reservation_id,digest,byte_size,metadata FROM wiki_late_task_artifacts
          WHERE task_id=$1 AND request_key=$2`, [execution.taskId, options.requestKey])).rows?.[0];
        if (!sameLateArtifact(existing, execution, options, saved.reference, metadata)) {
          return rollback(failure("Late artifact request already has different immutable evidence", "RADAR_LATE_ARTIFACT_CONFLICT"));
        }
        return Result.ok({ reference: saved.reference, duplicate: true, retained: true,
          budgetSettlement: budgetObservation(budgetSettlement) });
      }));
    } catch (error) {
      return failure(error, "RADAR_LATE_ARTIFACT_UNAVAILABLE", true);
    }
  }

  async function readLateRadarModelArtifacts({ afterCreatedAt = "", afterTaskId = "", afterRequestKey = "", limit = 20 } = {}) {
    if ((afterCreatedAt && !validTimestamp(afterCreatedAt)) || typeof afterTaskId !== "string" || afterTaskId.length > 1024
      || typeof afterRequestKey !== "string" || afterRequestKey.length > 64
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return failure("Invalid late artifact page", "RADAR_LATE_ARTIFACT_PAGE_INVALID");
    try {
      const result = await query(`SELECT task_id,request_key,job_id,lease_id,candidate_key,artifact_kind,
        input_revision,budget_request_revision,reservation_id,digest,byte_size,metadata,created_at,retired_at
        FROM wiki_late_task_artifacts
        WHERE ($1::timestamptz IS NULL OR (created_at,task_id,request_key)>($1::timestamptz,$2,$3))
        ORDER BY created_at,task_id,request_key LIMIT $4`, [afterCreatedAt || null, afterTaskId,
        afterTaskId ? afterRequestKey : "", limit + 1]);
      const rows = result.rows || [], page = rows.slice(0, limit).map(mapObservation);
      const last = page.at(-1);
      return Result.ok({ items: page, hasMore: rows.length > limit,
        nextCursor: rows.length > limit && last ? {
          afterCreatedAt: last.createdAt, afterTaskId: last.taskId, afterRequestKey: last.requestKey
        } : null });
    } catch (error) { return failure(error, "RADAR_LATE_ARTIFACT_UNAVAILABLE", true); }
  }

  async function readLateRadarModelArtifact({ taskId = "", requestKey = "" } = {}) {
    if (!validTaskId(taskId) || !validRequestKey(requestKey)) return failure("Invalid late artifact selector", "RADAR_LATE_ARTIFACT_SELECTOR_INVALID");
    try {
      const row = (await query(`SELECT late.task_id,late.request_key,late.job_id,late.lease_id,
        late.candidate_key,late.artifact_kind,late.input_revision,late.budget_request_revision,late.reservation_id,
        late.digest,late.byte_size,late.metadata,late.created_at,late.retired_at,artifact.payload
        FROM wiki_late_task_artifacts late LEFT JOIN wiki_task_artifacts artifact
          ON artifact.task_id=late.task_id AND artifact.digest=late.digest
        WHERE late.task_id=$1 AND late.request_key=$2`, [taskId, requestKey])).rows?.[0];
      if (!row) return failure("Late artifact not found", "RADAR_LATE_ARTIFACT_NOT_FOUND");
      if (row.retired_at) return failure("Late artifact payload was retired after its retention window", "RADAR_LATE_ARTIFACT_RETIRED");
      if (typeof row.payload !== "string" || Buffer.byteLength(row.payload, "utf8") !== Number(row.byte_size)
        || createHash("sha256").update(row.payload).digest("hex") !== row.digest) {
        return failure("Late artifact integrity check failed", "RADAR_LATE_ARTIFACT_INTEGRITY_FAILED");
      }
      return Result.ok({ ...mapObservation(row), value: JSON.parse(row.payload), readOnly: true });
    } catch (error) { return failure(error, "RADAR_LATE_ARTIFACT_UNAVAILABLE", true); }
  }

  return { writeLateRadarModelArtifact, readLateRadarModelArtifacts, readLateRadarModelArtifact };
}

function validateWrite(execution, options) {
  const candidateWork = execution?.kind === "candidate-work";
  const scanWork = execution?.kind === "scan-job";
  const publishedWork = Boolean(PUBLISHED_JOB_TYPES[execution?.kind]);
  if (!validTaskId(execution?.taskId) || (!scanWork && !validTaskId(execution?.candidateKey))
    || !validTaskId(execution?.leaseId)
    || (candidateWork
      ? !Number.isSafeInteger(Number(execution.version)) || Number(execution.version) < 1
      : (execution?.kind && !scanWork && !publishedWork) || !validTaskId(execution?.jobId))
    || (scanWork && execution.taskId !== radarScanTaskId(execution.jobId))
    || (publishedWork && !validTaskId(execution.entryId))
    || !validRequestKey(options.requestKey) || typeof options.artifactKind !== "string"
    || !options.artifactKind || options.artifactKind.length > 128
    || typeof options.inputRevision !== "string" || !options.inputRevision || options.inputRevision.length > 256
    || !validRequestKey(options.budgetRequestRevision)
    || typeof options.reservationId !== "string" || !options.reservationId || options.reservationId.length > 1024) {
    return failure("Invalid late artifact identity", "RADAR_LATE_ARTIFACT_IDENTITY_INVALID");
  }
  try {
    if (Buffer.byteLength(stableSerialize(normalizeMetadata(options.metadata)), "utf8") > 65536) {
      return failure("Late artifact metadata exceeds limit", "RADAR_LATE_ARTIFACT_METADATA_INVALID");
    }
  } catch { return failure("Late artifact metadata is invalid", "RADAR_LATE_ARTIFACT_METADATA_INVALID"); }
  return Result.ok();
}
function normalizeMetadata(value) { return value && typeof value === "object" && !Array.isArray(value) ? structuredClone(value) : {}; }
function validTaskId(value) { return typeof value === "string" && Boolean(value) && value.length <= 1024; }
function validRequestKey(value) { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
function validTimestamp(value) { return typeof value === "string" && !Number.isNaN(Date.parse(value)); }
function sameLateArtifact(row, execution, options, reference, metadata) {
  const identity = lateReceiptIdentity(execution);
  return row?.job_id === identity.jobId && row.lease_id === execution.leaseId
    && row.candidate_key === identity.artifactCandidateKey && row.artifact_kind === options.artifactKind
    && row.input_revision === options.inputRevision && row.budget_request_revision === options.budgetRequestRevision
    && row.reservation_id === options.reservationId
    && row.digest === reference.digest && Number(row.byte_size) === reference.bytes
    && stableSerialize(row.metadata) === stableSerialize(metadata);
}
function lateReceiptIdentity(execution) {
  if (execution.kind === "candidate-work") return {
    jobId: `candidate-work:${execution.candidateKey}`,
    jobType: "radar-candidate-work",
    receiptTaskId: execution.taskId,
    receiptCandidateKey: execution.candidateKey,
    artifactCandidateKey: execution.candidateKey,
    entryId: "",
    attemptId: execution.leaseId,
    statuses: ["released", "superseded", "expired"]
  };
  if (execution.kind === "scan-job") return { jobId: execution.jobId, jobType: "financing-radar-scan",
    receiptTaskId: execution.taskId, receiptCandidateKey: "", artifactCandidateKey: "", entryId: "",
    attemptId: execution.jobId,
    statuses: ["completed", "failed", "cancelled", "requeued", "superseded", "expired"] };
  if (PUBLISHED_JOB_TYPES[execution.kind]) return { jobId: execution.jobId,
    jobType: PUBLISHED_JOB_TYPES[execution.kind], receiptTaskId: execution.taskId,
    receiptCandidateKey: execution.candidateKey, allowLegacyUnbound: true,
    artifactCandidateKey: execution.candidateKey, entryId: execution.entryId, attemptId: execution.jobId,
    statuses: ["completed", "failed", "cancelled", "requeued", "superseded", "expired"] };
  return { jobId: execution.jobId, jobType: "ingest-materials", receiptTaskId: execution.taskId,
    receiptCandidateKey: execution.candidateKey, artifactCandidateKey: execution.candidateKey, entryId: "", attemptId: execution.jobId,
    statuses: ["completed", "failed", "cancelled", "requeued", "superseded"] };
}
function validReceipt(receipt, _execution, identity) {
  return Boolean(receipt && receipt.job_type === identity.jobType
    && identity.statuses.includes(receipt.terminal_status));
}
function validReceiptBudgetBinding(receipt, identity) {
  return receipt.task_id === identity.receiptTaskId && receipt.candidate_key === identity.receiptCandidateKey
    || (identity.allowLegacyUnbound === true && receipt.task_id === "" && receipt.candidate_key === "");
}
async function ensureExpiredCandidateReceipt(tx, execution, identity) {
  const existing = (await tx.query(`SELECT 1 FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [identity.jobId, execution.leaseId])).rows?.[0];
  if (existing) return;
  const row = (await tx.query(`SELECT candidate_key,version,lease_id,lease_expires_at,data,
    lease_expires_at <= clock_timestamp() AS expired
    FROM wiki_financing_radar_candidates WHERE candidate_key=$1 FOR UPDATE`,
  [execution.candidateKey])).rows?.[0];
  if (!row || row.lease_id !== execution.leaseId || !row.expired
    || Number(row.version) !== Number(execution.version)
    || row.data?.autoIngestTaskId !== execution.taskId) return;
  await tx.query(`INSERT INTO wiki_job_execution_receipts(
    job_id,lease_id,job_type,terminal_status,task_id,candidate_key,attempt_id,lease_expires_at,terminal_at
  ) VALUES($1,$2,'radar-candidate-work','expired',$3,$4,$5,$6,clock_timestamp())
  ON CONFLICT(job_id,lease_id) DO NOTHING`, [identity.jobId, execution.leaseId, execution.taskId,
    execution.candidateKey, identity.attemptId, row.lease_expires_at]);
}
async function ensureExpiredJobReceipt(tx, execution, identity) {
  const existing = (await tx.query(`SELECT 1 FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [identity.jobId, execution.leaseId])).rows?.[0];
  if (existing) return;
  const row = (await tx.query(`SELECT id,job_type,status,payload,lease_id,lease_expires_at,
    lease_expires_at <= clock_timestamp() AS expired
    FROM wiki_jobs WHERE id=$1 FOR UPDATE`, [execution.jobId])).rows?.[0];
  const entryId = row?.job_type === "person-ceo-enrichment" ? row.payload?.companyId : row?.payload?.entryId;
  if (!row || row.job_type !== identity.jobType || row.status !== "running"
    || (identity.entryId && entryId !== identity.entryId)
    || row.lease_id !== execution.leaseId || !row.expired) return;
  await tx.query(`INSERT INTO wiki_job_execution_receipts(
    job_id,lease_id,job_type,terminal_status,task_id,candidate_key,attempt_id,lease_expires_at,terminal_at,entry_id
  ) VALUES($1,$2,$3,'expired',$4,$5,$6,$7,clock_timestamp(),$8)
  ON CONFLICT(job_id,lease_id) DO NOTHING`, [identity.jobId, execution.leaseId, identity.jobType,
    identity.receiptTaskId, identity.receiptCandidateKey, identity.attemptId, row.lease_expires_at, identity.entryId]);
}
async function ensureExpiredRelationReceipt(tx, execution, identity) {
  const existing = (await tx.query(`SELECT 1 FROM wiki_job_execution_receipts
    WHERE job_id=$1 AND lease_id=$2`, [identity.jobId, execution.leaseId])).rows?.[0];
  if (existing) return;
  const row = (await tx.query(`SELECT id,owner_type,owner_id,projector_key,status,data,lease_expires_at,execution_deadline,
    (lease_expires_at <= clock_timestamp() OR execution_deadline <= clock_timestamp()) AS expired
    FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE`, [execution.jobId])).rows?.[0];
  if (!row || row.owner_type !== "wiki_entry" || row.owner_id !== execution.entryId
    || row.projector_key !== identity.jobType || row.status !== "running"
    || row.data?.executionId !== execution.leaseId || !row.expired) return;
  await tx.query(`INSERT INTO wiki_job_execution_receipts(
    job_id,lease_id,job_type,terminal_status,task_id,candidate_key,attempt_id,lease_expires_at,terminal_at,entry_id
  ) VALUES($1,$2,$3,'expired',$4,$5,$1,$6,clock_timestamp(),$7)
  ON CONFLICT(job_id,lease_id) DO NOTHING`, [identity.jobId, execution.leaseId, identity.jobType,
    identity.receiptTaskId, identity.receiptCandidateKey, row.lease_expires_at, identity.entryId]);
}
function lateBudgetOwner(execution) {
  return execution.kind === "scan-job"
    ? { ownerType: "radar_scan", ownerId: execution.jobId }
    : { ownerType: "radar_candidate", ownerId: execution.candidateKey };
}
function mapObservation(row) {
  return { taskId: row.task_id, requestKey: row.request_key, jobId: row.job_id, leaseId: row.lease_id,
    candidateKey: row.candidate_key, artifactKind: row.artifact_kind, inputRevision: row.input_revision,
    budgetRequestRevision: row.budget_request_revision,
    reservationId: row.reservation_id, digest: row.digest, byteSize: Number(row.byte_size),
    metadata: row.metadata || {}, createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    retiredAt: row.retired_at ? (row.retired_at instanceof Date ? row.retired_at.toISOString() : String(row.retired_at)) : "" };
}
function settleLateBudget(ledger, execution, options) {
  const checkpoint = structuredClone(ledger.data);
  try { validateModelBudgetCheckpoint(checkpoint, execution.taskId, checkpoint.limits); }
  catch (error) { return failure(error, "RADAR_LATE_ARTIFACT_BUDGET_INVALID"); }
  const call = checkpoint.calls.find(item => item.id === options.reservationId);
  if (!call || call.attemptId !== (execution.kind === "candidate-work"
    ? JSON.stringify(["candidate-work", execution.candidateKey, execution.leaseId, Number(execution.version)])
    : JSON.stringify([execution.jobId, execution.leaseId]))
    || call.requestRevision !== options.budgetRequestRevision) {
    return failure("Late artifact reservation does not match the original execution", "RADAR_LATE_ARTIFACT_BUDGET_CONFLICT");
  }
  if (call.status === "succeeded") {
    return failure("Late artifact reservation was already settled as successful", "RADAR_LATE_ARTIFACT_BUDGET_CONFLICT");
  }
  if (call.status === "uncertain") return Result.ok({ checkpoint, duplicate: true, reservationId: call.id });
  call.status = "uncertain";
  call.actualTokens = null;
  call.completedAt = Number(ledger.now_ms);
  checkpoint.updatedAt = call.completedAt;
  return Result.ok({ checkpoint, duplicate: false, reservationId: call.id });
}
function budgetObservation(settlement) {
  return { reservationId: settlement.reservationId, status: "uncertain", duplicate: settlement.duplicate === true };
}
function failure(error, code = "RADAR_LATE_ARTIFACT_UNAVAILABLE", retryable = false) {
  return Result.fail(error, { code, retryable });
}
module.exports = { createPostgresRadarLateArtifactStore };
