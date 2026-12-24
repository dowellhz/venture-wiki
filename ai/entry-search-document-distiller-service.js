"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { executeModelRequest } = require("./model-request-executor.js");
const { parseJsonObject } = require("./model-json-response.js");
const { runStructuredJsonModelCheckpoint } = require("./structured-json-model-checkpoint.js");
const { buildDistillationInput } = require("../entry/entry-search-document-service.js");

const ENTRY_SEARCH_DISTILLATION_PROMPT_VERSION = 1;

function createEntrySearchDocumentDistillerService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  modelRequestUrl = defaultModelRequestUrl,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function distillSearchDocument(entry = {}, context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if (!apiKey && config.requiresApiKey !== false) {
      return Result.fail("Model unavailable", { skipped: true });
    }
    const messages = buildDistillationMessages(entry);
    try {
      const auditMeta = { entryId: entry.id || "", entryType: entry.type || "" };
      const request = {
        operation: "entry_search_document_distillation",
        checkpointVersion: `entry-search-document-distillation-v${ENTRY_SEARCH_DISTILLATION_PROMPT_VERSION}`
      };
      const parameters = {
        temperature: 0,
        responseFormat: { type: "json_object" },
        outputTokenLimit: context.modelCallOutputTokenLimit
      };
      const result = await runStructuredJsonModelCheckpoint({
        context,
        config,
        request,
        messages,
        parameters,
        run: async (callContext, confirmResult, retainLateResult) => {
          const execution = await executeModelRequest({
            config,
            apiKey,
            label: "条目检索文档蒸馏",
            operation: request.operation,
            messages,
            temperature: parameters.temperature,
            maxTokens: parameters.outputTokenLimit,
            responseFormat: parameters.responseFormat,
            timeoutMs: Number(readRuntimeEnv("DEEPSEEK_SEARCH_DOCUMENT_TIMEOUT_MS") || 20000),
            context: callContext,
            signalWithTimeout,
            appendAuditEvent,
            fetchImpl,
            modelRequestUrl,
            recordUsage,
            readRuntimeEnv,
            auditMeta,
            usage: { type: "检索蒸馏", meta: auditMeta },
            httpErrorLabel: "Search document distiller",
            preserveResultOnConfirmationFailure: true,
            retainLateResult: retainLateResult
              ? detail => retainLateResult({ ...detail, model: config.model || "" })
              : undefined,
            beforeSuccessSettlement: confirmResult
              ? ({ payload, value }) => confirmResult({ value, model: config.model || "", usage: payload.usage || {} })
              : undefined,
            parseResponse: (payload) => normalizeDistillationArtifact(
              parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
            )
          });
          return { value: execution.value, model: config.model || "", usage: execution.payload?.usage || {} };
        }
      });
      const artifact = result.value;
      if (!hasUsefulArtifact(artifact)) return Result.fail("Distillation artifact is empty");
      return Result.ok({ artifact, model: config.model || "" });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      await audit.record("entry.search_document.distillation_failed", {
        actor: "条目检索文档蒸馏",
        entryId: entry.id || "",
        entryType: entry.type || "",
        reason: error.message || String(error)
      }).catch(() => {});
      return Result.fail(error);
    }
  }

  function resolveIdentity() {
    const config = getModelConfig();
    return {
      provider: config.provider || "deepseek",
      model: config.model || "",
      promptVersion: ENTRY_SEARCH_DISTILLATION_PROMPT_VERSION
    };
  }

  return { distillSearchDocument, resolveIdentity };
}

function buildDistillationMessages(entry = {}) {
  return [
    {
      role: "system",
      content: [
        "你负责把企业 Wiki 的长篇行业或速递正文蒸馏为只用于向量检索的结构化 artifact。",
        "只能使用输入正文中的事实，不得补充常识、推测或生成新结论。",
        "保留可检索的专有名词、公司、人物、产品、技术、市场、关键数据和明确结论。",
        "输出 JSON：oneLinePositioning 字符串；keyConclusions、entities、productsAndTechnologies、keywords 均为字符串数组。",
        "每个数组最多 12 项，每项简洁且可独立检索；不要输出 Markdown 或解释。"
      ].join("\n")
    },
    {
      role: "user",
      content: buildDistillationInput(entry)
    }
  ];
}

function normalizeDistillationArtifact(value = {}) {
  return {
    oneLinePositioning: cleanText(value.oneLinePositioning, 300),
    keyConclusions: normalizeTextArray(value.keyConclusions),
    entities: normalizeTextArray(value.entities),
    productsAndTechnologies: normalizeTextArray(value.productsAndTechnologies),
    keywords: normalizeTextArray(value.keywords)
  };
}

function normalizeTextArray(value) {
  const values = Array.isArray(value) ? value : [];
  return Array.from(new Set(values.map((item) => cleanText(item, 300)).filter(Boolean))).slice(0, 12);
}

function cleanText(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function hasUsefulArtifact(artifact = {}) {
  return Boolean(
    artifact.oneLinePositioning
    || artifact.keyConclusions?.length
    || artifact.entities?.length
    || artifact.productsAndTechnologies?.length
    || artifact.keywords?.length
  );
}

function defaultModelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

module.exports = {
  ENTRY_SEARCH_DISTILLATION_PROMPT_VERSION,
  createEntrySearchDocumentDistillerService,
  normalizeDistillationArtifact
};
