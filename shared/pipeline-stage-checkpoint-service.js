"use strict";

const { createHash } = require("node:crypto");
const { assertCheckpointPersisted } = require("./pipeline-checkpoint-contract.js");

const CHECKPOINT_VERSION = 1;

function createPipelineStageCheckpointService({
  context = {},
  requireConfirmation = false,
  namespace,
  taskId = "",
  inputRevision = "",
  modelRevision = "unconfigured",
  designVersion,
  promptVersion,
  stages = [],
  stageRevisions = {},
  budget = {},
  now = () => new Date().toISOString(),
  compactArtifacts = (artifacts) => artifacts
} = {}) {
  if (!namespace) throw new TypeError("pipeline checkpoint namespace is required");
  if (requireConfirmation && typeof context.checkpoint !== "function") throw new TypeError("Confirmed checkpoint requires a persistence callback");
  if (!designVersion) throw new TypeError("pipeline checkpoint designVersion is required");
  if (!promptVersion) throw new TypeError("pipeline checkpoint promptVersion is required");
  const identity = normalizeIdentity({ taskId, inputRevision, modelRevision, designVersion, promptVersion });
  const restored = context.checkpointData?.[namespace];
  const restoredCompatible = isCompatiblePipelineCheckpoint(restored, identity);
  let current = restoredCompatible
    ? restored
    : createCheckpoint(identity, budget, now);
  if (!restoredCompatible && restored && Object.keys(stageRevisions).length) {
    const reusable = [];
    for (const stage of stages) {
      if (!stageRevisions[stage] || stageRevisions[stage] !== restored.stageRevisions?.[stage]
        || !restored.completedStages?.includes(stage) || !restored.artifactsByStage?.[stage]) break;
      reusable.push(stage);
    }
    current.completedStages = reusable;
    current.artifactsByStage = Object.fromEntries(reusable.map((stage) => [stage, restored.artifactsByStage[stage]]));
  }
  current = { ...current, stageRevisions };
  let pendingSave = Promise.resolve();
  let failureRevision = 0;
  let lastFailure;

  function restore(stage) {
    if (!(current.completedStages || []).includes(stage)) return null;
    return current.artifactsByStage?.[stage] || null;
  }

  function save(stage, artifacts = {}, detail = {}) {
    const expectedFailureRevision = failureRevision;
    const operation = pendingSave.then(async () => {
      if (expectedFailureRevision !== failureRevision) throw lastFailure;
      try {
        return await persistStage(stage, artifacts, detail);
      } catch (error) {
        failureRevision += 1;
        lastFailure = error;
        throw error;
      }
    });
    // A failed write must reach its caller without poisoning later explicit retries.
    pendingSave = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function persistStage(stage, artifacts, detail) {
    const transient = stage === "failed" || stage === "pending";
    const completedStages = transient
      ? current.completedStages || []
      : unique([...(current.completedStages || []), stage]);
    const nextStep = detail.nextStep !== undefined
      ? String(detail.nextStep || "")
      : resolveNextStep(stages, completedStages);
    const next = {
      ...current,
      stage,
      completedStages,
      artifactsByStage: {
        ...(current.artifactsByStage || {}),
        ...(transient ? {} : { [stage]: compactArtifacts(artifacts, stage) })
      },
      partialByStage: {
        ...(current.partialByStage || {}),
        ...(detail.partialStage ? { [detail.partialStage.name]: detail.partialStage.artifact } : {})
      },
      retryCount: Number(detail.retryCount ?? current.retryCount ?? 0),
      failureReason: String(detail.failureReason || ""),
      elapsedMs: Number(detail.elapsedMs ?? current.elapsedMs ?? 0),
      ...(detail.manualRetryGrant ? { manualRetryGrant: detail.manualRetryGrant } : {}),
      nextStep,
      updatedAt: now()
    };
    if (typeof context.checkpoint === "function") {
      const result = await context.checkpoint({ [namespace]: next });
      if (requireConfirmation && result?.ok !== true) {
        throw Object.assign(new Error(result?.error || "Pipeline checkpoint 保存未确认"), {
          code: result?.code || "checkpoint_persistence_failed", retryable: result?.retryable !== false
        });
      }
      assertCheckpointPersisted(result);
    }
    current = next;
    context.checkpointData = { ...(context.checkpointData || {}), [namespace]: current };
    return current;
  }

  async function saveFailure(error, detail = {}) {
    return save("failed", {}, {
      ...detail,
      nextStep: detail.nextStep,
      failureReason: error?.message || String(error || "pipeline stage failed")
    });
  }

  return {
    canResumeExternalState: () => !restored || restoredCompatible,
    current: () => current,
    restore,
    save,
    saveFailure
  };
}

function createCheckpoint(identity, budget, now) {
  const timestamp = now();
  return {
    version: CHECKPOINT_VERSION,
    ...identity,
    stage: "",
    completedStages: [],
    artifactsByStage: {},
    budget: { ...budget },
    retryCount: 0,
    failureReason: "",
    nextStep: "",
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

function isCompatiblePipelineCheckpoint(value, identity = {}) {
  return value?.version === CHECKPOINT_VERSION
    && ["taskId", "inputRevision", "modelRevision", "designVersion", "promptVersion"]
      .every((key) => String(value?.[key] || "") === String(identity[key] || ""));
}

function buildPipelineInputRevision(input = {}) {
  return createHash("sha256").update(stableSerialize(compactInput(input))).digest("hex");
}

function compactInput(value, key = "") {
  if (Array.isArray(value)) return value.map((item) => compactInput(item));
  if (!value || typeof value !== "object") {
    if (/base64|bytes|buffer/iu.test(key) && typeof value === "string") {
      return { chars: value.length, sha256: createHash("sha256").update(value).digest("hex") };
    }
    return value;
  }
  return Object.keys(value).sort().reduce((result, childKey) => {
    if (value[childKey] !== undefined) result[childKey] = compactInput(value[childKey], childKey);
    return result;
  }, {});
}

function stableSerialize(value) {
  return JSON.stringify(value);
}

function normalizeIdentity(value) {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item || "")]));
}

function resolveNextStep(stages, completedStages) {
  return stages.find((stage) => !completedStages.includes(stage)) || "";
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

module.exports = {
  CHECKPOINT_VERSION,
  buildPipelineInputRevision,
  createPipelineStageCheckpointService,
  isCompatiblePipelineCheckpoint
};
