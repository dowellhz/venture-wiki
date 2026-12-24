"use strict";
const { PERSISTENCE_UNCONFIRMED_CODE, LEGACY_PERSISTENCE_ERROR } = require("./material-vector-index-recovery.js");
const { Result } = require("../../shared/result.js");

// The repository resolves provenance and owns ledger initialization under the job lease.
// A missing ledger is never initialized from a caller-supplied task or policy here.
function createIndexModelBudgetContextService({ repository, createBudgetService }) {
  async function prepare(job, context = {}) {
    context.signal?.throwIfAborted();
    const execution = { jobId: job?.id, leaseId: context.executionLease?.leaseId };
    if (!execution.jobId || !execution.leaseId
      || !["material-vector-index", "entry-search-index"].includes(job?.type)
      || typeof repository?.openIndexModelBudget !== "function"
      || typeof repository?.writeIndexModelBudget !== "function") return unavailable();
    try {
      const opened = await repository.openIndexModelBudget(execution);
      context.signal?.throwIfAborted();
      if (opened?.ok !== true) return opened || unavailable();
      const { identity, checkpoint } = opened;
      if (!identity?.taskId || identity.jobId !== execution.jobId || identity.leaseId !== execution.leaseId
        || !["radar", "standalone"].includes(identity.ownerKind)
        || !Number.isSafeInteger(opened.revision) || opened.revision < 0
        || checkpoint?.taskId !== identity.taskId
        || !Number.isSafeInteger(checkpoint?.requestOutputTokenLimit) || checkpoint.requestOutputTokenLimit <= 0) return unavailable();
      const ownedIdentity = Object.freeze(structuredClone(identity));
      const controller = new AbortController();
      const signal = context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal;
      let revision = opened.revision;
      const budget = createBudgetService({ taskId: identity.taskId,
        attemptId: JSON.stringify([execution.jobId, execution.leaseId]),
        policy: checkpoint.limits, checkpoint,
        saveCheckpoint: async next => {
          signal.throwIfAborted();
          try {
            const saved = await repository.writeIndexModelBudget(ownedIdentity, next, { expectedRevision: revision });
            if (saved?.ok !== true || saved.conflict || !Number.isSafeInteger(saved.revision) || saved.revision <= revision) {
              controller.abort(persistenceError(saved));
              return unavailable();
            }
            revision = saved.revision;
            signal.throwIfAborted();
            return saved;
          } catch (error) {
            controller.abort(persistenceError(error));
            throw signal.reason;
          }
        }
      });
      return Result.ok({ context: { ...context, signal, modelCallBudget: budget,
        radarBusinessTaskId: identity.taskId, modelCallOutputTokenLimit: checkpoint.requestOutputTokenLimit,
        modelResultCheckpointLimits: { maxUnits: 16, maxBytes: 1024 * 1024 },
        // Never retain an unrelated caller's artifact store across resolved ownership.
        modelArtifactStore: opened.modelArtifactStore } });
    } catch (error) {
      context.signal?.throwIfAborted();
      return Result.fail(error, { code: "INDEX_MODEL_BUDGET_UNAVAILABLE", retryable: false });
    }
  }
  return { prepare };
}
function persistenceError(result) {
  const causeCode = result?.causeCode || result?.code || (result?.conflict ? "revision_conflict" : "invalid_ack");
  return Object.assign(new Error(`${LEGACY_PERSISTENCE_ERROR} (${causeCode})`), {
    code: PERSISTENCE_UNCONFIRMED_CODE, causeCode, retryable: true
  });
}

function unavailable() {
  return Result.fail("索引需要已确认归属、执行租约和持久化原始预算", {
    code: "INDEX_MODEL_BUDGET_UNAVAILABLE", retryable: false
  });
}
module.exports = { createIndexModelBudgetContextService };
