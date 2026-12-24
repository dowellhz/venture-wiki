"use strict";

const { Result } = require("../shared/result.js");
const { resolveFinancingIngestTaskIdentity } = require("./financing-ingest-task-identity.js");

function createFinancingModelBudgetIdentityService({ store }) {
  async function resolve(execution) {
    const loaded = await store.readRadarModelBudgetCandidate(execution);
    if (!loaded?.ok) return loaded || unavailable();
    const identity = resolveFinancingIngestTaskIdentity(loaded.candidate);
    if (!identity.ok) return Result.fail(identity.error, { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false });
    const bound = await store.bindRadarModelBudgetIdentity(execution, loaded.candidate, identity.taskId);
    if (!bound?.ok) return bound || unavailable();
    return Result.ok({ task: { version: 1, taskId: identity.taskId,
      candidateKey: bound.candidate.storageKey, attemptId: execution.jobId } });
  }
  return { resolve };
}

function unavailable() { return Result.fail("预算身份持久化未确认", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", retryable: false }); }

module.exports = { createFinancingModelBudgetIdentityService };
