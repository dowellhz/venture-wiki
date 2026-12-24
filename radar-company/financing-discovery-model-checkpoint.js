"use strict";
const { extractJsonArray } = require("./financing-discovery-json-utils.js");
const { createModelArtifactCheckpoint } = require("../ai/public.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");

async function runFinancingDiscoveryModel({ context, config, maxTokens, prompt, operation, run }) {
  const taskId = context.radarBusinessTaskId;
  if (context.modelArtifactStore && !taskId) throw new Error("Discovery model artifact requires stable business identity");
  const checkpoint = context.modelCallBudget ? createModelArtifactCheckpoint({
    taskId, context, requireConfirmation: true,
    config: { model: config.extractionModel, provider: "financing-extraction", baseUrl: config.extractionBaseUrl },
    messages: [{ role: "user", content: prompt }], namespace: operation,
    stage: "response", artifactKey: "result", designVersion: "financing-discovery-model-v1",
    inputRevisionData: { maxTokens, outputTokenLimit: context.modelCallOutputTokenLimit },
    validate: result => {
      validateValue(result?.value, operation);
      if (!Array.isArray(result?.warnings)) throw new Error("Invalid discovery result warnings");
    }
  }) : null;
  context.signal?.throwIfAborted?.();
  // Missing/corrupt bindings are errors, not cache misses that authorize another paid call.
  const restored = await checkpoint?.restore();
  context.signal?.throwIfAborted?.();
  if (restored) {
    recordModelCallWarnings(context, restored.warnings);
    return restored.value;
  }
  const callContext = { ...context, modelCallWarnings: [] };
  try {
    let checkpointConfirmed = false;
    let checkpointConfirmationFailed = false;
    const confirmValue = checkpoint
      ? async value => {
        try {
          await checkpoint.save({ value, warnings: [...callContext.modelCallWarnings] });
          checkpointConfirmed = true;
        } catch (error) {
          checkpointConfirmationFailed = true;
          throw Object.assign(error, { code: "FINANCING_MODEL_CHECKPOINT_UNCONFIRMED" });
        }
      }
      : undefined;
    const value = await run(callContext, confirmValue);
    validateValue(value, operation);
    context.signal?.throwIfAborted?.();
    if (checkpoint && !checkpointConfirmationFailed && (!checkpointConfirmed || callContext.modelCallWarnings.length)) await observeModelCall(callContext, "FINANCING_MODEL_CHECKPOINT_UNCONFIRMED", () => checkpoint.save({
      value, warnings: [...callContext.modelCallWarnings]
    }));
    context.signal?.throwIfAborted?.();
    return value;
  } finally { recordModelCallWarnings(context, callContext.modelCallWarnings); }
}
function validateValue(value, operation) {
  if (operation === "financing_candidate_extraction") {
    if (typeof value !== "string" || !Array.isArray(JSON.parse(extractJsonArray(value)))) throw new Error("Invalid discovery extraction array");
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid discovery model result");
}
module.exports = { runFinancingDiscoveryModel };
