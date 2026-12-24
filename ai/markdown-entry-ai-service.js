"use strict";

const { buildMarkdownPolishMessages, buildMarkdownSummaryMessages, markdownGenerationRevisions } = require("./markdown-entry-model-contract.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { executeMarkdownModelRequest } = require("./markdown-model-checkpoint-request.js");
const { observeModelCall } = require("../shared/model-call-observation.js");

function createMarkdownEntryAiService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage,
  fixedLayoutTypes = "行业、速递、人物或政策法规"
}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function polishMarkdownEntry(payload = {}, context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const markdown = String(payload.markdown || "").trim();
    if (!markdown) return markdown;
    try {
      const auditMeta = { file: payload.material?.title || payload.title || "", entryType: payload.type || "" };
      const result = await executeMarkdownModelRequest({
        config,
        apiKey,
        label: "Markdown 正文整理",
        operation: "markdown_polish",
        fallbackValue: markdown,
        temperature: 0.1,
        messages: buildMarkdownPolishMessages(payload, { fixedLayoutTypes, maxInputChars: Number(readRuntimeEnv("MARKDOWN_POLISH_MAX_INPUT_CHARS") || 120000) }),
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_ANALYSIS_TIMEOUT_MS") || 30000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "文档整理", meta: auditMeta },
        httpErrorLabel: "DeepSeek",
        parseResponse: (body) => {
          const content = String(body.choices?.[0]?.message?.content || "").trim();
          if (!content) throw new Error("DeepSeek 返回空正文");
          return stripMarkdownFence(content);
        }
      });
      await observeModelCall(context, "MARKDOWN_SUCCESS_AUDIT_UNCONFIRMED", () => audit.record("model.markdown_polish.success", {
        actor: "DeepSeek",
        file: payload.material?.title || payload.title || "",
        model: config.model,
        type: payload.type || ""
      }));
      return result.value;
    } catch (error) {
      if (error.code === "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" || (context.signal?.aborted && isAbortError(error))) throw error;
      throw error;
    }
  }

  async function summarizeMarkdownEntry(payload = {}, context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const markdown = String(payload.markdown || "").trim();
    if (!markdown) return "";
    try {
      const auditMeta = { file: payload.material?.title || payload.title || "", entryType: payload.type || "" };
      const result = await executeMarkdownModelRequest({
        config,
        apiKey,
        label: "Markdown 摘要",
        operation: "markdown_summary",
        temperature: 0.1,
        messages: buildMarkdownSummaryMessages(payload, { fixedLayoutTypes, maxInputChars: Number(readRuntimeEnv("MARKDOWN_SUMMARY_MAX_INPUT_CHARS") || 60000) }),
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_SUMMARY_TIMEOUT_MS") || 20000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "摘要", meta: auditMeta },
        httpErrorLabel: "DeepSeek",
        parseResponse: (body) => {
          const content = String(body.choices?.[0]?.message?.content || "").trim();
          if (!content) throw new Error("DeepSeek 返回空摘要");
          return stripMarkdownFence(content).replace(/^摘要[:：]\s*/i, "").trim();
        }
      });
      await observeModelCall(context, "MARKDOWN_SUCCESS_AUDIT_UNCONFIRMED", () => audit.record("model.markdown_summary.success", {
        actor: "DeepSeek",
        file: payload.material?.title || payload.title || "",
        model: config.model,
        type: payload.type || ""
      }));
      return result.value;
    } catch (error) {
      if (error.code === "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" || (context.signal?.aborted && isAbortError(error))) throw error;
      await observeModelCall(context, "MARKDOWN_FAILURE_AUDIT_UNCONFIRMED", () => audit.record("model.markdown_summary.failed", {
        actor: "DeepSeek",
        file: payload.material?.title || payload.title || "",
        type: payload.type || "",
        reason: error.message
      }));
      return "";
    }
  }

  return { polishMarkdownEntry, summarizeMarkdownEntry,
    getMarkdownGenerationRevisions: context => markdownGenerationRevisions({ config: getModelConfig(), modelRequestUrl, readRuntimeEnv, fixedLayoutTypes, context }) };
}

function stripMarkdownFence(content) {
  return String(content || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

module.exports = {
  createMarkdownEntryAiService,
  stripMarkdownFence
};
