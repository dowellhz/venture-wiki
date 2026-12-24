"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createPipelineStageCheckpointService } = require("../shared/pipeline-stage-checkpoint-service.js");

function createModelResultCheckpoint({ taskId: explicitTaskId, context, config, messages, namespace, stage, artifactKey, designVersion, validate, inputRevisionData, requireConfirmation = false }) {
  if ((!context.modelCallBudget && !explicitTaskId) || typeof context.checkpoint !== "function") return null;
  const taskId = explicitTaskId || context.radarBusinessTaskId;
  if (!taskId) throw new Error("预算内模型阶段缺少稳定业务身份");
  const hash = value => createHash("sha256").update(stableSerialize(value)).digest("hex");
  const checkpoint = createPipelineStageCheckpointService({ context, namespace, taskId, requireConfirmation,
    inputRevision: hash(inputRevisionData === undefined ? messages : { messages, inputRevisionData }),
    modelRevision: hash({ model: config.model, provider: config.provider || config.providerId, baseUrl: config.baseUrl }),
    designVersion, promptVersion: hash(messages[0]), stages: [stage]
  });
  function assertValue(value) {
    validate(value);
    if (Buffer.byteLength(JSON.stringify(value), "utf8") > 262144) throw new Error("模型结果 checkpoint 超出 256 KiB 上限");
  }
  return {
    completedAt: () => checkpoint.current().updatedAt,
    restore: () => {
      const artifact = checkpoint.restore(stage);
      if (!artifact) return null;
      assertValue(artifact[artifactKey]);
      return structuredClone(artifact[artifactKey]);
    },
    save: async value => {
      assertValue(value);
      assertAggregateCapacity(context, namespace, value);
      await checkpoint.save(stage, { [artifactKey]: structuredClone(value) });
    }
  };
}

function assertAggregateCapacity(context, namespace, value) {
  const limits = context.modelResultCheckpointLimits;
  if (!limits || typeof limits !== "object") return;
  const keys = Object.keys(context.checkpointData || {}).filter(key => /^(?:markdownModel|structuredJson)_/.test(key));
  const isNew = !Object.hasOwn(context.checkpointData || {}, namespace);
  const maxUnits = positiveInteger(limits.maxUnits);
  if (maxUnits && isNew && keys.length >= maxUnits) throw capacityError("模型结果 checkpoint 单元数量超限");
  const maxBytes = positiveInteger(limits.maxBytes);
  if (!maxBytes) return;
  const existingBytes = keys.reduce((total, key) => (
    total + (key === namespace ? 0 : Buffer.byteLength(JSON.stringify(context.checkpointData[key]), "utf8"))
  ), 0);
  if (existingBytes + Buffer.byteLength(JSON.stringify(value), "utf8") > maxBytes) {
    throw capacityError("模型结果 checkpoint 总大小超限");
  }
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function capacityError(message) {
  return Object.assign(new Error(message), { code: "MODEL_RESULT_CHECKPOINT_CAPACITY_EXCEEDED" });
}

module.exports = { createModelResultCheckpoint };
