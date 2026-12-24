"use strict";

const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { executeModelRequest } = require("../ai/model-execution-public.js");

function createLegalModelAnswerer({
  getModelConfig,
  fetchImpl = globalThis.fetch,
  appendAuditEvent = null,
  timeoutMs = 30000
} = {}) {
  if (typeof getModelConfig !== "function") return null;

  function isAvailable() {
    const config = getModelConfig("qa") || {};
    return Boolean(config.apiKey) || config.requiresApiKey === false;
  }

  async function answer({ question = "", contexts = [], history = [], instructions = "" } = {}) {
    return callJsonModel({
      operation: "legal_document_answer",
      systemPrompt: instructions,
      userPrompt: buildUserPrompt({ question, contexts, history }),
      temperature: 0.1,
      tokenMeta: { question: String(question || "").slice(0, 120), contextCount: contexts.length }
    });
  }

  async function rewriteQuestion({ question = "", jurisdictions = {}, history = [] } = {}) {
    const parsed = await callJsonModel({
      operation: "legal_query_rewrite",
      systemPrompt: buildRewriteSystemPrompt(),
      userPrompt: buildRewriteUserPrompt({ question, jurisdictions, history }),
      temperature: 0,
      tokenMeta: { question: String(question || "").slice(0, 120), jurisdictions }
    });
    return {
      rewrittenQuestion: String(parsed.rewrittenQuestion || parsed.query || "").trim(),
      queryPlan: normalizeQueryPlan(parsed.queryPlan || parsed.plan || parsed),
      engine: "legal-model"
    };
  }

  async function reviewAnswer({ question = "", answer = "", citations = [], contexts = [], answerMode = "file", instructions = "" } = {}) {
    return callJsonModel({
      operation: "legal_document_answer_review",
      systemPrompt: instructions,
      userPrompt: buildReviewUserPrompt({ question, answer, citations, contexts, answerMode }),
      temperature: 0,
      tokenMeta: { question: String(question || "").slice(0, 120), contextCount: contexts.length, answerMode }
    });
  }

  async function callJsonModel({ operation = "", systemPrompt = "", userPrompt = "", temperature = 0.1, tokenMeta = {} } = {}) {
    const rawConfig = getModelConfig("qa") || {};
    const config = { ...rawConfig, model: rawConfig.model || "deepseek-chat" };
    const apiKey = String(config.apiKey || "").trim();
    if (!apiKey && config.requiresApiKey !== false) throw new Error("legal model api key is not configured");
    const result = await executeModelRequest({
      config,
      apiKey,
      label: "法律问答模型",
      operation,
      temperature,
      responseFormat: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      timeoutMs,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage: recordTokenUsage,
      auditMeta: tokenMeta,
      usage: { type: "问答", meta: tokenMeta },
      httpErrorLabel: "Legal model",
      parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "")
    });
    return result.value;
  }

  return { answer, reviewAnswer, rewriteQuestion, isAvailable };
}

function buildUserPrompt({ question = "", contexts = [], history = [] } = {}) {
  const conversationHistory = normalizeConversationHistory(history);
  return [
    `问题：${question}`,
    "",
    "历史问答（仅用于理解连续追问，不得作为事实或法律依据）：",
    conversationHistory.length ? JSON.stringify(conversationHistory, null, 2) : "无",
    "",
    "contexts:",
    JSON.stringify(contexts.map((context) => ({
      id: context.id,
      citationId: context.citationId,
      fileId: context.fileId,
      title: context.title,
      quote: context.quote,
      text: context.text,
      locator: context.locator
    })), null, 2)
  ].join("\n");
}

function buildRewriteSystemPrompt() {
  return [
    "你是法律检索查询改写助手。",
    "把用户的口语问题改写成更专业、可用于检索法律文件的中文法律问题。",
    "不要回答问题，不要给法律意见，不要添加上传材料之外的事实。",
    "如果问题涉及美国法律，保留英文法律术语或美国法关键词；如果涉及中国法律，使用中国法常用术语。",
    "同时提取通用查询计划，不要判断或输出某个预设业务分类。",
    "queryPlan 包含 entities、relations、jurisdictions、legalIssues、documentHints、ambiguities，字段值均为字符串数组。",
    "输出 JSON：rewrittenQuestion,queryPlan。"
  ].join("\n");
}

function normalizeQueryPlan(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    entities: normalizeStringArray(source.entities),
    relations: normalizeStringArray(source.relations),
    jurisdictions: normalizeStringArray(source.jurisdictions),
    legalIssues: normalizeStringArray(source.legalIssues || source.legal_issues),
    documentHints: normalizeStringArray(source.documentHints || source.document_hints),
    ambiguities: normalizeStringArray(source.ambiguities)
  };
}

function normalizeStringArray(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 12);
}

function buildReviewUserPrompt({ question = "", answer = "", citations = [], contexts = [], answerMode = "file" } = {}) {
  return [
    `回答模式：${answerMode}`,
    `用户问题：${question}`,
    "候选回答：",
    answer,
    "候选引用：",
    JSON.stringify(citations, null, 2),
    "可用 contexts（修订不得超出这些材料；常识模式允许明确标注的一般知识）：",
    JSON.stringify(contexts, null, 2)
  ].join("\n");
}

function buildRewriteUserPrompt({ question = "", jurisdictions = {}, history = [] } = {}) {
  const conversationHistory = normalizeConversationHistory(history, { limit: 6, maxTextLength: 360 });
  return [
    `用户问题：${question}`,
    "历史问答（仅用于理解追问指代，不要把历史当作证据）：",
    conversationHistory.length ? JSON.stringify(conversationHistory, null, 2) : "无",
    `资料法域统计：中国法律 ${Number(jurisdictions.cn || 0)} 个，美国法律 ${Number(jurisdictions.us || 0)} 个。`,
    "请输出适合检索上传法律文件的 rewrittenQuestion。"
  ].join("\n");
}

function normalizeConversationHistory(history = [], { limit = 8, maxTextLength = 700 } = {}) {
  return (Array.isArray(history) ? history : [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .slice(-limit)
    .map((message) => ({
      role: message.role,
      content: truncateText(String(message.content || message.answer || "").replace(/\s+/g, " ").trim(), maxTextLength)
    }))
    .filter((message) => message.content);
}

function truncateText(value = "", maxLength = 700) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "https://api.deepseek.com").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

function parseJsonObject(content = "") {
  const trimmed = String(content || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("legal model response is not JSON");
  return JSON.parse(trimmed.slice(start, end + 1));
}

module.exports = {
  createLegalModelAnswerer,
  buildUserPrompt,
  buildReviewUserPrompt,
  buildRewriteSystemPrompt,
  buildRewriteUserPrompt,
  normalizeConversationHistory,
  modelRequestUrl
};
