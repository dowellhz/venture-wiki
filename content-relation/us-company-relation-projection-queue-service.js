"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry-core.js");

const PROJECTOR_KEY = "us_company_funding_v1";

function createUsCompanyRelationProjectionQueueService({
  repository,
  appendAuditEvent = async () => {},
  retryOptions = {}
} = {}) {
  const persistTask = withRetry(async (task) => {
    if (!repository?.enqueueProjectionTask) {
      throw new Error("content relation projection task repository is required");
    }
    const result = await repository.enqueueProjectionTask(task);
    if (result?.ok === false) throw new Error(result.error || "US company relation projection enqueue failed");
    return result;
  }, {
    maxAttempts: 3,
    baseDelayMs: 50,
    maxDelayMs: 200,
    backoff: "exponential",
    ...retryOptions
  });
  const persistReconciliation = withRetry(async (options) => {
    if (!repository?.enqueueMissingUsCompanyProjectionTasks) {
      throw new Error("US company relation reconciliation repository is required");
    }
    const result = await repository.enqueueMissingUsCompanyProjectionTasks(options);
    if (result?.ok === false) throw new Error(result.error || "US company relation reconciliation failed");
    return result;
  }, {
    maxAttempts: 3,
    baseDelayMs: 50,
    maxDelayMs: 200,
    backoff: "exponential",
    ...retryOptions
  });

  async function enqueueUsCompany(companyId, options = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("companyId is required");
    const task = {
      ownerType: "us_company",
      ownerId: id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: String(options.sourceRevision || "").trim(),
      actor: String(options.actor || "").trim()
    };
    try {
      return await persistTask(task);
    } catch (error) {
      const reason = error?.message || String(error);
      await appendAuditEvent("us_company.content_relation_projection.enqueue_failed", {
        actor: task.actor || "US radar",
        companyId: id,
        projectorKey: PROJECTOR_KEY,
        sourceRevision: task.sourceRevision,
        reason,
        retryable: true
      }).catch(() => {});
      return Result.fail(reason, {
        companyId: id,
        projectorKey: PROJECTOR_KEY,
        retryable: true
      });
    }
  }

  async function reconcileMissingUsCompanies(options = {}) {
    const limit = Math.max(1, Math.min(Number(options.limit || 500), 5000));
    try {
      return await persistReconciliation({ limit });
    } catch (error) {
      const reason = error?.message || String(error);
      await appendAuditEvent("us_company.content_relation_projection.reconciliation_failed", {
        actor: String(options.actor || "US radar worker"),
        limit,
        reason,
        retryable: true
      }).catch(() => {});
      return Result.fail(reason, { retryable: true, limit });
    }
  }

  return { enqueueUsCompany, reconcileMissingUsCompanies };
}

module.exports = {
  PROJECTOR_KEY,
  createUsCompanyRelationProjectionQueueService
};
