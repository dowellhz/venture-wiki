"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { validateManualEvidenceSourceIntent } = require("../../../radar-company/manual-evidence-source-intent.js");
const { planManualEvidenceStageRecovery } = require("../../../radar-company/manual-evidence-stage-recovery.js");
function createPostgresManualEvidenceStageRecoveryStore({ withClient }) {
  async function restoreManualEvidenceSourceProgress(intent) {
    const valid = validateManualEvidenceSourceIntent(intent);
    if (!valid.ok) return valid;
    if (intent.version !== 2) return Result.ok({ restored: false, disposition: "legacy" });
    return withClient(client => withTransaction(client, async tx => {
      const found = await tx.query(`SELECT *, lease_expires_at IS NOT NULL AND lease_expires_at<=clock_timestamp() AS lease_expired
        FROM wiki_financing_radar_candidates WHERE candidate_key=$1 FOR UPDATE`, [intent.identity.candidateKey]);
      const plan = planManualEvidenceStageRecovery(intent, found.rows[0]);
      if (!plan.ok || !plan.restored) return plan;
      const updated = await tx.query(`UPDATE wiki_financing_radar_candidates SET version=version+1,updated_at=clock_timestamp(),
        work_checkpoint=$4::jsonb,
        data=data || $5::jsonb || jsonb_build_object('workflowWork', COALESCE(data->'workflowWork','{}'::jsonb)
          || jsonb_build_object('version',version+1,'checkpoint',$4::jsonb))
        WHERE candidate_key=$1 AND version=$2 AND lease_id=$3 AND lease_expires_at<=clock_timestamp()
          AND workflow_outcome NOT IN ('published','archived') RETURNING version`,
      [intent.identity.candidateKey, intent.identity.version, intent.identity.leaseId, JSON.stringify(plan.checkpoint), JSON.stringify(plan.sourcePatch)]);
      if (updated.rows.length !== 1) return Result.fail("来源阶段恢复条件已变化", { code: "RADAR_SOURCE_STAGE_RECOVERY_CONFLICT" });
      return Result.ok({ restored: true, disposition: "restored", version: Number(updated.rows[0].version), intentId: intent.id });
    }));
  }
  return { restoreManualEvidenceSourceProgress };
}
module.exports = { createPostgresManualEvidenceStageRecoveryStore };
