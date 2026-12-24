"use strict";

const { legacyOutage, semanticOperation } = require("./semantic-service-recovery.js");
const { Result } = require("../shared/result.js");
const { RETIRED_MODEL_BUDGET_KIND } = require("../ai/public.js");

function createFinancingModelBudgetSessionService({ store, createBudgetService, initializeCheckpoint = null }) {
  if (typeof store?.readRadarModelBudget !== "function" || typeof store?.writeRadarModelBudget !== "function"
    || typeof createBudgetService !== "function") throw new TypeError("Durable radar model budget dependencies required");

  async function open({ identity, policy, initialCheckpoint = null }) {
    const execution = Object.freeze({ ...identity });
    const loaded = await store.readRadarModelBudget(execution);
    if (!loaded?.ok) return loaded || Result.fail("预算账本读取未确认", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE" });
    // A missing ledger is not evidence of zero historical model usage.
    let checkpoint = loaded.checkpoint || initialCheckpoint;
    if (checkpoint?.kind === RETIRED_MODEL_BUDGET_KIND) return Result.fail("预算账本已退役，累计消耗保留，不能重新授予额度", {
      code: "RADAR_MODEL_BUDGET_RETIRED", retryable: false, retirement: checkpoint,
      retainedDraftId: loaded.candidate?.autoIngestDraftId || ""
    });
    if (!checkpoint && initializeCheckpoint) {
      const initialized = await initializeCheckpoint({ identity: execution, candidate: loaded.candidate });
      if (!initialized?.ok) return initialized;
      checkpoint = initialized.checkpoint;
    }
    if (!checkpoint) return Result.fail("历史模型消耗尚未核对，不能自动创建零消耗预算", {
      code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false,
      retainedDraftId: loaded.candidate?.autoIngestDraftId || ""
    });
    let revision = loaded.revision;
    let budget;
    try {
      const candidate = loaded.candidate;
      const semantic = candidate?.semanticNormalization || {};
      const isRecovery = execution.kind === "candidate-work" && candidate?.workflowWork?.purpose === "normalize_semantics"
        && candidate.workflowWork.leaseId === execution.leaseId && candidate.workflow?.stage === "semantic_pending"
        && !semantic.recoveryStopped && !semantic.serviceWait?.exhausted && (semantic.serviceWait || legacyOutage(semantic));
      budget = createBudgetService({ taskId: execution.taskId,
        ...(isRecovery ? { recoveryOperation: semanticOperation(semantic) } : {}),
        attemptId: JSON.stringify(execution.kind === "candidate-work"
          ? ["candidate-work", execution.candidateKey, execution.leaseId, execution.version]
          : [execution.jobId, execution.leaseId]), policy: policy || checkpoint.limits, checkpoint,
        saveCheckpoint: async next => {
          const saved = await store.writeRadarModelBudget(execution, next, { expectedRevision: revision });
          if (saved?.ok) revision = saved.revision;
          return saved;
        }
      });
    } catch (error) {
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false });
    }
    const modelArtifactStore = typeof store.readRadarModelArtifact === "function" && typeof store.writeRadarModelArtifact === "function"
      ? Object.freeze({ read: reference => store.readRadarModelArtifact(execution, reference),
        write: (value, options) => store.writeRadarModelArtifact(execution, value, options),
        ...(typeof store.findRadarModelArtifact === "function" ? { find: requestKey => store.findRadarModelArtifact(execution, requestKey) } : {}) }) : undefined;
    const lateModelArtifactKinds = ["candidate-work", "scan-job", "classification-job", "fact-audit-job",
      "remediation-job", "relation-projection", "ceo-recovery-job", "person-enrichment-job"];
    const lateModelArtifactStore = (!execution.kind || lateModelArtifactKinds.includes(execution.kind))
      && typeof store.writeLateRadarModelArtifact === "function"
      ? Object.freeze({ write: (value, options) => store.writeLateRadarModelArtifact(execution, value, options) })
      : undefined;
    return Result.ok({ budget, ...(modelArtifactStore ? { modelArtifactStore } : {}),
      ...(lateModelArtifactStore ? { lateModelArtifactStore } : {}),
      candidate: loaded.candidate, outputTokenLimit: checkpoint.requestOutputTokenLimit });
  }

  return { open };
}

module.exports = { createFinancingModelBudgetSessionService };
