"use strict";

const COMPANY_MODEL_RESULT_PREFIX = "companyModelResult_";
const MATERIAL_MODEL_CHECKPOINT_MAX_BYTES = 1024 * 1024;
const MATERIAL_MODEL_CHECKPOINT_MAX_UNITS = 32;

function createMaterialEnrichmentCheckpointContext({
  context = {},
  checkpointKey,
  materialCheckpoint = {},
  checkpointManager
}) {
  const materialModelCheckpoints = Object.fromEntries(
    Object.entries(materialCheckpoint).filter(([key]) => isMaterialCheckpointNamespace(key))
  );
  const checkpointData = {
    ...(context.checkpointData || {}),
    ...materialModelCheckpoints,
    publicEnrichment: materialCheckpoint.publicEnrichment || null
  };
  const parentCheckpoint = context.checkpoint;
  const derived = {
    ...context,
    publicEnrichmentTaskId: checkpointKey,
    checkpointData,
    checkpoint: async (patch = {}) => {
      const entries = Object.entries(patch);
      const materialPatch = Object.fromEntries(
        entries.filter(([key]) => key === "publicEnrichment" || isMaterialCheckpointNamespace(key))
      );
      const parentPatch = Object.fromEntries(
        entries.filter(([key]) => key !== "publicEnrichment" && !isMaterialCheckpointNamespace(key))
      );
      if (Object.keys(materialPatch).length) {
        assertMaterialModelCheckpointBudget(derived.checkpointData, materialPatch);
        await checkpointManager.patchMaterial(checkpointKey, materialPatch);
        Object.assign(derived.checkpointData, materialPatch);
      }
      if (Object.keys(parentPatch).length && typeof parentCheckpoint === "function") {
        const result = await parentCheckpoint(parentPatch);
        if (result === false || result?.ok === false || result?.conflict) return result;
        Object.assign(derived.checkpointData, parentPatch);
      }
      return { ok: true };
    }
  };
  return derived;
}

function assertMaterialModelCheckpointBudget(current, patch) {
  const modelCheckpoints = Object.fromEntries(
    Object.entries({ ...current, ...patch }).filter(([key]) => isMaterialCheckpointNamespace(key))
  );
  if (Object.keys(modelCheckpoints).length > MATERIAL_MODEL_CHECKPOINT_MAX_UNITS
    || Buffer.byteLength(JSON.stringify(modelCheckpoints), "utf8") > MATERIAL_MODEL_CHECKPOINT_MAX_BYTES) {
    throw Object.assign(new Error("材料模型 checkpoint 超出持久化上限"), {
      code: "MATERIAL_MODEL_CHECKPOINT_LIMIT_EXCEEDED",
      retryable: false
    });
  }
}

function isMaterialCheckpointNamespace(key) {
  return String(key || "").startsWith(COMPANY_MODEL_RESULT_PREFIX);
}

module.exports = {
  COMPANY_MODEL_RESULT_PREFIX,
  MATERIAL_MODEL_CHECKPOINT_MAX_BYTES,
  MATERIAL_MODEL_CHECKPOINT_MAX_UNITS,
  assertMaterialModelCheckpointBudget,
  createMaterialEnrichmentCheckpointContext,
  isMaterialCheckpointNamespace
};
