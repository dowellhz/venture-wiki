const { parseJsonObject, executeModelRequest } = require("../ai/model-execution-public.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { finalizeQaResult } = require("./result-finalizer.js");
const { formatConversationHistory } = require("./retrieval-strategy.js");
const {
  PROVENANCE_STATUS,
  buildUnverifiedProvenanceResult,
  normalizeProvenanceStatus,
  requiresExternalEvidence
} = require("./citation-provenance-policy.js");

async function answerQuestionWithContextsModel({
  timeoutMs = 30000,
  question,
  entryId,
  conversationHistory = [],
  contexts = [],
  fallback,
  apiKey,
  getModelConfig,
  fetchImpl,
  normalizeCitations,
  audit,
  appendAuditEvent,
  ragEvaluationService,
  observabilityService,
  retrievalTrace,
  strategy,
  engine = "deepseek"
}) {
  const config = getModelConfig("qa");
  const provenanceRequired = requiresExternalEvidence(strategy);
  try {
    const auditMeta = { entryId, question: String(question || "").slice(0, 120) };
    const execution = await executeModelRequest({
      config,
      apiKey,
      label: "知识库问答",
      operation: engine,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      messages: [
          { role: "system", content: buildContextAnswerSystemPrompt(strategy) },
          { role: "user", content: buildContextAnswerUserPrompt({ question, conversationHistory, contexts }) }
      ],
      timeoutMs,
      appendAuditEvent,
      fetchImpl,
      recordUsage: recordTokenUsage,
      auditMeta,
      usage: { type: "问答", meta: auditMeta },
      httpErrorLabel: "DeepSeek",
      parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "")
    });
    const parsed = execution.value;
    const citations = normalizeCitations(parsed.citations, contexts, {
      externalOnly: provenanceRequired,
      fallbackToContexts: !provenanceRequired
    });
    const provenanceStatus = provenanceRequired
      ? normalizeProvenanceStatus(parsed.provenanceStatus)
      : "";
    const output = provenanceRequired && (
      provenanceStatus !== PROVENANCE_STATUS.SUPPORTED
      || !citations.length
    )
      ? buildUnverifiedProvenanceResult({ status: provenanceStatus, engine })
      : {
        ok: true,
        engine,
        answer: parsed.answer || fallback.answer,
        citations,
        ...(provenanceRequired ? { provenanceStatus } : {})
      };
    await audit.record("qa.deepseek.success", {
      actor: engine === "fast-entry-deepseek" ? "DeepSeek快速问答" : "DeepSeek",
      question,
      entryId,
      citations: output.citations.length,
      ...(provenanceRequired ? { provenanceStatus: output.provenanceStatus } : {})
    });
    return finalizeQaResult({
      question,
      entryId,
      contexts,
      result: output,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy,
      appendAuditEvent
    });
  } catch (error) {
    await audit.record("qa.deepseek.fallback", {
      actor: "系统",
      question,
      entryId,
      reason: error.message
    });
    const fallbackResult = provenanceRequired
      ? buildUnverifiedProvenanceResult({ engine })
      : fallback;
    return finalizeQaResult({
      question,
      entryId,
      contexts,
      result: fallbackResult,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy,
      appendAuditEvent
    });
  }
}

function buildContextAnswerSystemPrompt(strategy = {}) {
  const provenanceRequired = requiresExternalEvidence(strategy);
  return [
    "你是企业内部 Wiki 问答助手。只能根据提供的上下文回答。",
    "输出 JSON：answer,citations。answer 用中文，关键事实后保留 [C1] 这类引用。",
    "citations 是数组，每项包含 id,title,sourceTitle。不能编造上下文没有的信息。",
    "用户最近对话历史只用于理解代词、省略和追问，不可当作事实来源。",
    provenanceRequired
      ? "用户正在追问某项声明的外部出处。Wiki 条目正文和生成报告自身不是外部证据；只有明确支持核心声明的外部网页、上传文件或归档原文才可引用。仅主题相关但未支持具体结论的材料不得引用。"
      : "",
    provenanceRequired
      ? "额外输出 provenanceStatus，只能是 supported、unverified 或 conflicting。只有外部上下文直接支持核心声明时才可输出 supported；否则必须输出 unverified/conflicting，citations 置空并明确说明无法核验。"
      : "",
    "若问题涉及投资人、融资、招股书最早投资人或[编纂]前投资者，必须区分创始股东/创始人出资与外部机构投资者；上下文同时存在时要同时说明，并明确最早外部机构投资者。",
    "若上下文写明某主体是另一投资者的名义股东、代名人或 nominee，不得把名义主体当作最终投资人；应回答其背后的真实投资者名称。"
  ].join("\n");
}

function buildContextAnswerUserPrompt({ question, conversationHistory = [], contexts = [] }) {
  return [
    `问题：${question}`,
    formatConversationHistory(conversationHistory),
    "",
    "上下文：",
    contexts.map((item, index) => [
      `[C${index + 1}] 条目：${item.entryTitle}`,
      `来源：${item.sourceTitle}`,
      `证据类型：${item.sourceType || "unknown"}`,
      item.url ? `外部链接：${item.url}` : "",
      item.markdownPath ? `归档位置：${item.markdownPath}` : "",
      `内容：${item.text}`
    ].filter(Boolean).join("\n")).join("\n\n")
  ].filter(Boolean).join("\n");
}

async function answerQuestionWithGeneralModelFallback({
  question,
  conversationHistory = [],
  apiKey,
  getModelConfig,
  fetchImpl,
  audit,
  appendAuditEvent
}) {
  const config = getModelConfig("qa");
  try {
    const auditMeta = { question: String(question || "").slice(0, 120) };
    const execution = await executeModelRequest({
      config,
      apiKey,
      label: "通用知识问答",
      operation: "general_fallback",
      temperature: 0.25,
      responseFormat: { type: "json_object" },
      messages: [
          {
            role: "system",
            content: "你是企业知识问答助手。当前本地知识库没有检索到可用证据。请直接用通用知识回答用户问题；如果问题需要最新事实、内部资料或精确信息而你无法确认，要明确说明不确定。输出 JSON：answer。"
          },
          {
            role: "user",
            content: [
              `问题：${question}`,
              formatConversationHistory(conversationHistory)
            ].filter(Boolean).join("\n")
          }
      ],
      timeoutMs: 30000,
      appendAuditEvent,
      fetchImpl,
      recordUsage: recordTokenUsage,
      auditMeta,
      usage: { type: "问答", meta: auditMeta },
      httpErrorLabel: "DeepSeek",
      parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "")
    });
    const parsed = execution.value;
    const answer = String(parsed.answer || "").trim();
    await audit.record("qa.general_fallback.success", {
      actor: "QA",
      question,
      model: config.model
    });
    return {
      ok: true,
      engine: "model-fallback",
      answer: answer || "暂时没有可用回答。",
      citations: []
    };
  } catch (error) {
    await audit.record("qa.general_fallback.failure", {
      actor: "QA",
      question,
      reason: error.message
    });
    return {
      ok: true,
      engine: "local",
      answer: "暂时没有可用回答。",
      citations: []
    };
  }
}

function shouldUseDirectModelFallback(question) {
  const text = String(question || "").trim();
  return /^(?:你好|您好|嗨|hi|hello|哈喽|在吗|在不在|早上好|晚上好|下午好)[啊呀嘛\!\！。.\s]*$/i.test(text)
    || /(?:你是(?:什么|哪种|哪个)?模型|你是什么|你是谁|你用的什么模型|模型版本|底层模型|系统提示|prompt|提示词)/i.test(text);
}

module.exports = {
  answerQuestionWithContextsModel,
  answerQuestionWithGeneralModelFallback,
  shouldUseDirectModelFallback
};
