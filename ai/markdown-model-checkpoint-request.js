"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelArtifactCheckpoint } = require("./model-artifact-checkpoint.js");
const { executeModelRequest } = require("./model-request-executor.js");
const { resolveModelRequestUrl } = require("./model-request-utils.js");
const { observeModelCall, recordModelCallWarnings, recordModelResultWarnings } = require("../shared/model-call-observation.js");

async function executeMarkdownModelRequest(request) {
  const context = request.context || {};
  const taskId = context.radarBusinessTaskId || context.jobId;
  const endpoint = (request.modelRequestUrl || resolveModelRequestUrl)(request.config);
  const namespace = `markdownModel_${createHash("sha256").update(stableSerialize([request.operation, request.messages])).digest("hex").slice(0, 24)}`;
  const checkpoint = taskId ? createModelArtifactCheckpoint({ taskId, context, config: request.config,
    messages: request.messages, namespace, stage: "response", artifactKey: "result", designVersion: "markdown-model-result-v1", requireConfirmation: true,
    inputRevisionData: { endpoint, operation: request.operation, temperature: request.temperature,
      outputTokenLimit: context.modelCallOutputTokenLimit, maxTokens: request.maxTokens, responseFormat: request.responseFormat, extraBody: request.extraBody },
    validate: result => {
      if (typeof result?.value !== "string" || !result.value.trim() || !Array.isArray(result.warnings)) throw new Error("Markdown 模型回执无效");
    }
  }) : null;
  let restored;
  try { restored = await checkpoint?.restore(); }
  catch (error) { throw Object.assign(new Error("Markdown 模型结果恢复未确认", { cause: error }), { code: "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" }); }
  if (restored) {
    recordModelCallWarnings(context, restored.warnings);
    return { value: restored.value, replayed: true };
  }
  if (!request.apiKey && request.config.requiresApiKey !== false) return { value: request.fallbackValue || "" };
  context.signal?.throwIfAborted?.();
  let checkpointConfirmed = false;
  let checkpointConfirmationFailed = false;
  const result = await executeModelRequest({
    ...request,
    modelRequestUrl: () => endpoint,
    preserveResultOnConfirmationFailure: true,
    retainLateResult: checkpoint
      ? detail => checkpoint.saveLate({ value: detail.value, warnings: [...(context.modelCallWarnings || [])] }, detail)
      : request.retainLateResult,
    beforeSuccessSettlement: checkpoint
      ? async detail => {
        await request.beforeSuccessSettlement?.(detail);
        try {
          await checkpoint.save({ value: detail.value, warnings: [...(context.modelCallWarnings || [])] });
          checkpointConfirmed = true;
        } catch (error) {
          checkpointConfirmationFailed = true;
          throw Object.assign(error, { code: "MARKDOWN_MODEL_CHECKPOINT_UNCONFIRMED" });
        }
      }
      : request.beforeSuccessSettlement
  });
  recordModelResultWarnings(context, result);
  if (checkpoint && !checkpointConfirmationFailed && (!checkpointConfirmed || result.modelCallWarnings?.length)) await observeModelCall(context, "MARKDOWN_MODEL_CHECKPOINT_UNCONFIRMED", () => checkpoint.save({
    value: result.value, warnings: context.modelCallWarnings || []
  }));
  return result;
}
module.exports = { executeMarkdownModelRequest };
