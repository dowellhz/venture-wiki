"use strict";
const { Result } = require("../shared/result.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const MODEL_CHECKPOINTS = Object.freeze({
  ai_relation_extraction_v1: Object.freeze({ namespace: "relationExtractionModel", stage: "extracted", artifact: "relations" }),
  content_connection_planner_v1: Object.freeze({ namespace: "contentConnectionModel", stage: "planned", artifact: "connections" })
});

function validateRelationModelCheckpoint(task, patch, previous = {}) {
  const definition = MODEL_CHECKPOINTS[task.projectorKey];
  if (!definition || !patch || Object.keys(patch).length !== 1 || !patch[definition.namespace]) return invalid();
  const value = patch[definition.namespace];
  if (value.version !== 1 || value.taskId !== task.id || value.stage !== definition.stage
    || !["inputRevision", "modelRevision", "designVersion", "promptVersion"].every(key => typeof value[key] === "string" && value[key])
    || value.completedStages?.length !== 1 || value.completedStages[0] !== definition.stage
    || !Array.isArray(value.artifactsByStage?.[definition.stage]?.[definition.artifact])
    || Buffer.byteLength(JSON.stringify(patch), "utf8") > 270336) return invalid();
  const old = previous[definition.namespace];
  if (old?.completedStages?.includes(definition.stage)
    && ["taskId", "inputRevision", "modelRevision", "designVersion", "promptVersion"].every(key => old[key] === value[key])
    && stableSerialize(old) !== stableSerialize(value)) {
    return Result.fail("已完成关系模型 checkpoint 不得覆盖或回退", { code: "RELATION_MODEL_CHECKPOINT_CONFLICT", conflict: true });
  }
  return Result.ok({ checkpointData: { [definition.namespace]: structuredClone(value) } });
}
function invalid() { return Result.fail("关系模型 checkpoint 身份、阶段或大小无效", { code: "RELATION_MODEL_CHECKPOINT_INVALID" }); }
module.exports = { MODEL_CHECKPOINTS, validateRelationModelCheckpoint };
