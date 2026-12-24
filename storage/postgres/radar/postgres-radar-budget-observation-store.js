"use strict";
const { Result } = require("../../../shared/result.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");
const { observeModelBudget } = require("../../../ai/model-budget-observation.js");

function createPostgresRadarBudgetObservationStore({ query }) {
  async function readRadarModelBudgetObservations({ afterTaskId = "", limit = 100 } = {}) {
    if (typeof afterTaskId !== "string" || afterTaskId.length > 1024
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      return Result.fail("Invalid observation page bounds", { code: "RADAR_BUDGET_OBSERVATION_INVALID" });
    }
    const result = await query(`SELECT task_id, owner_type, owner_id, updated_at, data,
      statement_timestamp() AS observed_at FROM wiki_pipeline_stage_checkpoints
      WHERE namespace=$1 AND task_id > $2 ORDER BY task_id LIMIT $3`,
    [RADAR_MODEL_BUDGET_NAMESPACE, afterTaskId, limit + 1]);
    const rows = result.rows.slice(0, limit);
    const records = rows.map(row => {
      const observed = observeModelBudget(row.data);
      return { ledgerId: row.task_id, ownerType: row.owner_type, ownerId: row.owner_id,
        updatedAt: row.updated_at, ...observed };
    });
    return Result.ok({ scope: "ledger-page", usageUnit: "tokens", isInvoice: false,
      // Multiple pages are independent snapshots; callers must not claim an atomic global total.
      snapshotScope: "single-statement", observedAt: result.rows[0]?.observed_at || null,
      afterTaskId, records, invalidRecords: records.filter(record => !record.ok).length,
      hasMore: result.rows.length > limit,
      nextTaskId: result.rows.length > limit ? rows.at(-1).task_id : null });
  }
  return { readRadarModelBudgetObservations };
}

module.exports = { createPostgresRadarBudgetObservationStore };
