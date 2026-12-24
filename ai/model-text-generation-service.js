"use strict";

const { Result } = require("../shared/result.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { executeMarkdownModelRequest } = require("./markdown-model-checkpoint-request.js");
const { normalizeModelMessages, resolveModelRequestUrl } = require("./model-request-utils.js");

function createModelTextGenerationService({
  getModelConfig,
  appendAuditEvent = async () => {},
  signalWithTimeout,
  fetchImpl,
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage,
  modelRequestUrl = resolveModelRequestUrl
} = {}) {
  function isEnabled() {
    if (typeof getModelConfig !== "function" || typeof signalWithTimeout !== "function" || typeof fetchImpl !== "function") return false;
    const config = getModelConfig() || {};
    return Boolean(config.model && (config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || config.requiresApiKey === false));
  }

  async function generateText(request = {}, context = {}) {
    if (typeof getModelConfig !== "function") return Result.fail("文本生成模型配置不可用");
    if (typeof signalWithTimeout !== "function") return Result.fail("文本生成模型超时控制不可用");
    if (typeof fetchImpl !== "function") return Result.fail("文本生成模型网络客户端不可用");
    const config = getModelConfig() || {};
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if (!apiKey && config.requiresApiKey !== false) return Result.fail("文本生成模型 API Key 未配置");
    const label = String(request.label || "文本生成").trim();
    const operation = String(request.operation || "text_generation").trim();
    const messages = normalizeModelMessages(request.messages, request.prompt);
    const timeoutMs = positiveNumber(request.timeoutMs, 240000);
    const auditMeta = request.auditMeta && typeof request.auditMeta === "object" ? request.auditMeta : {};
    try {
      const generation = await executeMarkdownModelRequest({
        config,
        apiKey,
        label,
        operation,
        messages,
        temperature: finiteNumber(request.temperature, 0.1),
        maxTokens: positiveNumber(request.maxTokens, 12000),
        timeoutMs,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        usage: {
          domain: request.usageDomain || "",
          type: request.usageType || "入库生成",
          meta: auditMeta
        },
        auditMeta,
        maxAttempts: request.maxAttempts,
        retryDelayMs: request.retryDelayMs,
        readRuntimeEnv,
        parseResponse: (body) => {
          const text = String(body.choices?.[0]?.message?.content || "").trim();
          if (!text) throw new Error(`${label}未返回有效文本`);
          return text;
        }
      });
      return Result.ok({
        text: generation.value,
        model: config.model || "",
        usage: generation.payload?.usage || {},
        checkpointReused: generation.replayed === true
      });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return Result.fail(error);
    }
  }

  return { isEnabled, generateText };
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

module.exports = { createModelTextGenerationService };
