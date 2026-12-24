"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { manualEvidenceReviewSnapshotHash } = require("../../../shared/manual-evidence-review-contract.js");
const { createPostgresAuditStore } = require("../postgres-audit-core.js");
const { RADAR_MODEL_BUDGET_NAMESPACE, MANUAL_EVIDENCE_RETENTION_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
function createPostgresManualEvidenceReviewStore({ query, withClient }) {
  async function readManualEvidenceRecoveryReview(candidateId, read = query) {
    const result = await read(`SELECT c.candidate_key, c.version, c.workflow_outcome, c.lease_id, c.lease_expires_at,
      c.data->>'id' AS candidate_id, c.data->>'autoIngestTaskId' AS business_task_id,
      c.data->>'autoIngestDraftId' AS draft_id, c.data->>'autoIngestEntryId' AS entry_id,
      c.data->'sourceTextSnapshot' AS source_snapshot,
      c.work_checkpoint->'manualEvidence' AS evidence_stage,
      c.work_checkpoint->'manualEvidenceRecovery' AS recovery,
      c.work_checkpoint->'manualEvidenceTimeBudget' AS time_budget,
      c.work_checkpoint#>'{manualEvidenceProgress,fetchBudget}' AS fetch_budget,
      b.task_id AS ledger_id, b.owner_type, b.owner_id, b.revision AS ledger_revision, b.data AS model_budget,
      COALESCE((SELECT jsonb_agg(retained.data ORDER BY retained.task_id) FROM
        (SELECT task_id,data FROM wiki_pipeline_stage_checkpoints WHERE namespace=$3 AND owner_id=c.candidate_key ORDER BY task_id LIMIT 64) retained), '[]'::jsonb) AS retained_sources,
      statement_timestamp() AS observed_at
      FROM wiki_financing_radar_candidates c LEFT JOIN wiki_pipeline_stage_checkpoints b
        ON b.namespace=$2 AND b.task_id=$2 || ':' || (c.data->>'autoIngestTaskId')
      WHERE c.data->>'id'=$1 ORDER BY c.candidate_key LIMIT 2`, [candidateId, RADAR_MODEL_BUDGET_NAMESPACE, MANUAL_EVIDENCE_RETENTION_NAMESPACE]);
    return result.rows;
  }
  async function confirmManualEvidenceRecoveryReview(input) {
    return withClient(client => withTransaction(client, async tx => {
      const candidates = await tx.query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE data->>'id'=$1 ORDER BY candidate_key LIMIT 2 FOR UPDATE", [input.candidateId]);
      if (candidates.rows.length !== 1) return Result.fail("候选不存在或身份不唯一", { code: "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED" });
      await tx.query(`SELECT b.task_id FROM wiki_pipeline_stage_checkpoints b
        JOIN wiki_financing_radar_candidates c ON b.task_id=$2 || ':' || (c.data->>'autoIngestTaskId')
        WHERE c.candidate_key=$1 AND b.namespace=$2 FOR UPDATE OF b`, [candidates.rows[0].candidate_key, RADAR_MODEL_BUDGET_NAMESPACE]);
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`${MANUAL_EVIDENCE_RETENTION_NAMESPACE}:${candidates.rows[0].candidate_key}`]);
      const rows = await readManualEvidenceRecoveryReview(input.candidateId, tx.query.bind(tx));
      if (rows.length !== 1 || manualEvidenceReviewSnapshotHash(rows[0]) !== input.expectedSnapshotHash) {
        return Result.fail("候选或账本已变化，请重新核验", { code: "RADAR_EVIDENCE_REVIEW_CONFLICT" });
      }
      const row = rows[0], id = `manual-evidence-review:${input.expectedSnapshotHash}`;
      const existing = (await tx.query("SELECT detail FROM wiki_audit_events WHERE id=$1", [id])).rows[0];
      if (existing) {
        if (["candidateId", "actor", "evidence", "conclusion"].some(key => existing.detail[key] !== input[key])) {
          return Result.fail("同一核验快照已有不同确认记录", { code: "RADAR_EVIDENCE_REVIEW_CONFLICT" });
        }
        return Result.ok({ receipt: existing.detail, replayed: true, budgetChanged: false });
      }
      const receipt = { version: 1, id, candidateId: input.candidateId, candidateKey: row.candidate_key,
        candidateVersion: row.version, taskId: row.business_task_id || null, ledgerRevision: row.ledger_revision || null,
        snapshotHash: input.expectedSnapshotHash, actor: input.actor, evidence: input.evidence, conclusion: input.conclusion,
        confirmedAt: new Date(row.observed_at).toISOString(), budgetChanged: false, recoveryUnblocked: false };
      const saved = await createPostgresAuditStore({ query: tx.query.bind(tx) }).recordAuditEvent({ id,
        type: "financing.radar.manual_evidence_review", at: receipt.confirmedAt, detail: receipt });
      if (!saved.ok) throw new Error(saved.error);
      return Result.ok({ receipt, replayed: false, budgetChanged: false });
    }));
  }
  return { readManualEvidenceRecoveryReview, confirmManualEvidenceRecoveryReview };
}
module.exports = { createPostgresManualEvidenceReviewStore };
