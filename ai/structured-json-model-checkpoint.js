"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelArtifactCheckpoint } = require("./model-artifact-checkpoint.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");

async function runStructuredJsonModelCheckpoint({ context, config, request, messages, parameters, run }) {
  const taskId = context.radarBusinessTaskId || context.jobId;
  const requestKey = createHash("sha256").update(stableSerialize([
    request.operation || "structured_json_generation",
    messages
  ])).digest("hex").slice(0, 24);
  const checkpoint = request.checkpointVersion && taskId ? createModelArtifactCheckpoint({
    taskId, context, config, messages, requireConfirmation: true,
    namespace: `structuredJson_${requestKey}`,
    stage: "response", artifactKey: "result", designVersion: request.checkpointVersion,
    inputRevisionData: parameters,
    validate: result => {
      if (!result?.value || typeof result.value !== "object" || Array.isArray(result.value)
        || typeof result.model !== "string" || !Array.isArray(result.warnings)) throw new Error("Invalid structured JSON checkpoint");
    }
  }) : null;
  if (request.checkpointVersion && context.modelArtifactStore && !taskId) throw new Error("Structured JSON checkpoint requires stable business identity");
  context.signal?.throwIfAborted?.();
  const restored = await checkpoint?.restore();
  context.signal?.throwIfAborted?.();
  if (restored) {
    recordModelCallWarnings(context, restored.warnings);
    return { value: restored.value, model: restored.model, usage: restored.usage,
      ...(restored.warnings.length ? { modelCallWarnings: restored.warnings } : {}) };
  }
  const callContext = { ...context, modelCallWarnings: [] };
  try {
    let checkpointConfirmed = false;
    let checkpointConfirmationFailed = false;
    const confirmResult = checkpoint
      ? async result => {
        try {
          await checkpoint.save({ ...result, warnings: [...callContext.modelCallWarnings] });
          checkpointConfirmed = true;
        } catch (error) {
          checkpointConfirmationFailed = true;
          throw Object.assign(error, { code: "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED" });
        }
      }
      : undefined;
    const retainLateResult = checkpoint
      ? detail => checkpoint.saveLate({ value: detail.value, model: detail.model || "", usage: detail.payload?.usage || {},
        warnings: [...callContext.modelCallWarnings] }, detail)
      : undefined;
    const result = await run(callContext, confirmResult, retainLateResult);
    context.signal?.throwIfAborted?.();
    if (checkpoint && !checkpointConfirmationFailed && (!checkpointConfirmed || callContext.modelCallWarnings.length)) await observeModelCall(callContext, "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED", () => checkpoint.save({
      ...result, warnings: [...callContext.modelCallWarnings]
    }));
    context.signal?.throwIfAborted?.();
    return { ...result, ...(callContext.modelCallWarnings.length ? { modelCallWarnings: [...callContext.modelCallWarnings] } : {}) };
  } finally { recordModelCallWarnings(context, callContext.modelCallWarnings); }
}
module.exports = { runStructuredJsonModelCheckpoint };
