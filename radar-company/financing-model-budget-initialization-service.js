"use strict";
const { Result } = require("../shared/result.js");
const { createHistoricalModelBudgetCheckpoint } = require("../ai/public.js");

function createFinancingModelBudgetInitializationService({ getPolicy, now = Date.now }) {
  function initialize({ identity, candidate = {} }) {
    try {
      const result = createHistoricalModelBudgetCheckpoint({ taskId: identity?.taskId, policy: getPolicy(), nowMs: now(),
        historicalDates: [candidate.firstSeenAt, candidate.createdAt, candidate.autoIngestAt], actor: "radar-budget-migration",
        history: { autoIngestAttempts: candidate.autoIngestAttempts ?? null,
          previousJobId: candidate.schedulingRecovery?.previousJobId || "", boundJobId: candidate.autoIngestJobId || "",
          retainedDraftId: candidate.autoIngestDraftId || "", firstSeenAt: candidate.firstSeenAt || candidate.createdAt || "" }
      });
      return result.ok ? result : Result.fail(result.error, { code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false });
    } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false });
    }
  }
  return { initialize };
}
module.exports = { createFinancingModelBudgetInitializationService };
