"use strict";
const { recordModelResultWarnings } = require("../shared/model-call-observation.js");
const { createHash } = require("node:crypto");
const { createModelResultCheckpoint } = require("./model-result-checkpoint.js");
const { executeModelRequest } = require("./model-request-executor.js");
const { resolveModelRequestUrl } = require("./model-request-utils.js");

async function executeCompanyModelRequest(request, stageKey, { validateValue, inputRevisionData } = {}) {
  const context = request.context || {};
  const taskId = context.radarBusinessTaskId || context.jobId;
  if (!taskId || typeof context.checkpoint !== "function") return executeModelRequest(request);
  const endpoint = (request.modelRequestUrl || resolveModelRequestUrl)(request.config);
  const checkpoint = createModelResultCheckpoint({ taskId, context, config: request.config,
    messages: request.messages, namespace: `companyModelResult_${createHash("sha256").update(stageKey).digest("hex").slice(0, 20)}`,
    stage: "response", artifactKey: "result", designVersion: "company-model-result-v1",
    inputRevisionData: { endpoint, operation: request.operation, stageKey, temperature: request.temperature,
      responseFormat: request.responseFormat, extraBody: request.extraBody, maxTokens: request.maxTokens,
      outputTokenLimit: context.modelCallOutputTokenLimit,
      ...(inputRevisionData === undefined ? {} : { stageInput: inputRevisionData }) },
    validate: result => {
      if (!result?.value || typeof result.value !== "object" || Array.isArray(result.value)) throw new Error("公司模型结果 checkpoint 必须包含结构化对象");
      validateValue?.(result.value);
    }
  });
  const restored = checkpoint.restore();
  if (restored) {
    recordResultWarnings(context, stageKey, restored);
    return { ...restored, replayed: true };
  }
  let checkpointConfirmed = false;
  let checkpointConfirmationError = null;
  const result = await executeModelRequest({
    ...request,
    modelRequestUrl: () => endpoint,
    preserveResultOnConfirmationFailure: true,
    beforeSuccessSettlement: async detail => {
      await request.beforeSuccessSettlement?.(detail);
      try {
        await checkpoint.save({ value: detail.value });
        checkpointConfirmed = true;
      } catch (error) {
        checkpointConfirmationError = error;
        throw Object.assign(error, { code: error.code || "MODEL_RESULT_CHECKPOINT_UNCONFIRMED" });
      }
    }
  });
  recordResultWarnings(context, stageKey, result);
  if (checkpointConfirmationError) {
    const warning = { stageKey, code: checkpointConfirmationError.code || "MODEL_RESULT_CHECKPOINT_UNCONFIRMED",
      error: checkpointConfirmationError.message, retryable: checkpointConfirmationError.retryable !== false };
    rememberWarning(context, warning);
    await Promise.resolve().then(() => request.appendAuditEvent?.("model.checkpoint.unconfirmed", warning)).catch(() => {});
    return { ...result, checkpointWarning: warning };
  }
  if (checkpointConfirmed && !result.modelCallWarnings?.length) return result;
  try {
    await checkpoint.save({ value: result.value, ...(result.budgetSettlement ? { budgetSettlement: result.budgetSettlement } : {}),
      ...(result.modelCallWarnings?.length ? { modelCallWarnings: result.modelCallWarnings } : {}) });
  } catch (error) {
    // The response is valid even when its reusable checkpoint was not confirmed.
    // Keep it available for the caller's visible draft and coarse stage persistence.
    const warning = { stageKey, code: error.code || "MODEL_RESULT_CHECKPOINT_UNCONFIRMED", error: error.message, retryable: error.retryable !== false };
    rememberWarning(context, warning);
    await Promise.resolve().then(() => request.appendAuditEvent?.("model.checkpoint.unconfirmed", warning)).catch(() => {});
    return { ...result, checkpointWarning: warning };
  }
  return result;
}
function recordResultWarnings(context, stageKey, result) {
  const collected = { modelCallWarnings: [] };
  recordModelResultWarnings(collected, result);
  for (const { ok: _ok, ...warning } of collected.modelCallWarnings) rememberWarning(context, { ...warning, stageKey });
}

function rememberWarning(context, warning) {
  const warnings = context.companyModelCheckpointWarnings ||= [];
  if (warnings.some(item => item.stageKey === warning.stageKey && item.code === warning.code && item.error === warning.error)) return;
  if (warnings.length < 32) warnings.push(warning);
  else warnings[31].omittedWarnings = (warnings[31].omittedWarnings || 0) + 1;
}
module.exports = { executeCompanyModelRequest };
