"use strict";

const { Result, resultFailureMetadata } = require("../shared/result.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { normalizeModelMessages, resolveModelRequestUrl } = require("./model-request-utils.js");
const { parseModelJsonObject } = require("./model-json-response.js");
const { recordModelResultWarnings } = require("../shared/model-call-observation.js");
const { runStructuredJsonModelCheckpoint } = require("./structured-json-model-checkpoint.js");
const { executeModelRequest } = require("./model-request-executor.js");

function createStructuredJsonModelService({
  getModelConfig,
  appendAuditEvent = async () => {},
  signalWithTimeout,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => undefined,
  recordUsage = recordTokenUsage,
  modelRequestUrl = resolveModelRequestUrl
} = {}) {
  async function generateJson(request = {}, context = {}) {
    if (typeof getModelConfig !== "function") return Result.fail("结构化模型配置不可用");
    if (typeof signalWithTimeout !== "function") return Result.fail("结构化模型超时控制不可用");
    const config = getModelConfig() || {};
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const label = String(request.label || "结构化 JSON 生成").trim();
    const operation = String(request.operation || "structured_json_generation").trim();
    const messages = normalizeModelMessages(request.messages, request.prompt);
    const timeoutMs = positiveNumber(request.timeoutMs, 120000);
    const auditMeta = request.auditMeta && typeof request.auditMeta === "object" ? request.auditMeta : {};
    try {
      const endpoint = modelRequestUrl(config);
      const parameters = { temperature: Number.isFinite(Number(request.temperature)) ? Number(request.temperature) : 0,
        maxTokens: positiveNumber(request.maxTokens, 8000), responseFormat: { type: "json_object" },
        extraBody: structuredJsonThinkingConfig(config, request), outputTokenLimit: context.modelCallOutputTokenLimit };
      const result = await runStructuredJsonModelCheckpoint({ context, request, messages, parameters,
        config: { ...config, baseUrl: endpoint }, run: async (callContext, confirmResult, retainLateResult) => {
        if (!apiKey && config.requiresApiKey !== false) throw new Error("结构化模型 API Key 未配置");
        const generation = await executeModelRequest({
          config,
          apiKey,
          label,
          operation,
          messages,
          temperature: parameters.temperature,
          maxTokens: parameters.maxTokens,
          responseFormat: parameters.responseFormat,
          extraBody: parameters.extraBody,
          timeoutMs,
          context: callContext,
          signalWithTimeout,
          appendAuditEvent,
          fetchImpl,
          readRuntimeEnv,
          modelRequestUrl: () => endpoint,
          recordUsage,
          usage: {
            domain: request.usageDomain || "",
            type: request.usageType || "入库生成",
            meta: auditMeta
          },
          auditMeta,
          maxAttempts: request.maxAttempts,
          retryDelayMs: request.retryDelayMs,
          preserveResultOnConfirmationFailure: true,
          retainLateResult: retainLateResult
            ? detail => retainLateResult({ ...detail, model: config.model || "" })
            : undefined,
          beforeSuccessSettlement: confirmResult
            ? ({ payload, value }) => confirmResult({ value, model: config.model || "", usage: payload.usage || {} })
            : undefined,
          parseResponse: (body) => parseModelJsonObject(body.choices?.[0]?.message?.content || "", {
              errorMessage: `${label}未返回合法 JSON`
          })
        });
        recordModelResultWarnings(callContext, generation);
        return { value: generation.value, model: config.model || "", usage: generation.payload.usage || {} };
      } });
      return Result.ok(result);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return Result.fail(error, resultFailureMetadata(error));
    }
  }

  return { generateJson };
}

function structuredJsonThinkingConfig(config = {}, request = {}) {
  if (!isDeepSeekConfig(config)) return {};
  const requested = String(request.thinking || "").trim().toLowerCase();
  return {
    thinking: {
      type: requested === "enabled" ? "enabled" : "disabled"
    }
  };
}

function isDeepSeekConfig(config = {}) {
  if (String(config.providerId || config.provider || "").trim().toLowerCase() === "deepseek") return true;
  try {
    return new URL(String(config.baseUrl || "")).hostname === "api.deepseek.com";
  } catch {
    return false;
  }
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

module.exports = {
  createStructuredJsonModelService,
  normalizeMessages: normalizeModelMessages,
  resolveModelRequestUrl
};
