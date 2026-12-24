const { parseJsonObject, executeModelRequest } = require("../ai/model-execution-public.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const {
  formatConversationHistory,
  normalizeQueryKey
} = require("./retrieval-strategy.js");
const { requiresExternalEvidence } = require("./citation-provenance-policy.js");

async function callAgenticQaModel({
  question,
  contexts,
  conversationHistory = [],
  strategy,
  apiKey,
  getModelConfig,
  fetchImpl,
  mode,
  appendAuditEvent
}) {
  const config = getModelConfig("qa");
  const provenanceRequired = requiresExternalEvidence(strategy);
  const operation = `agentic_${mode || "qa"}`;
  const auditMeta = { question: String(question || "").slice(0, 120), contexts: contexts.length };
  const execution = await executeModelRequest({
    config,
    apiKey,
    label: "Agentic RAG 问答",
    operation,
    temperature: 0.15,
    responseFormat: { type: "json_object" },
    messages: [
          {
            role: "system",
            content: [
              "你是 Claude Code 风格的 Agentic RAG 问答代理，使用本地知识库工具结果回答企业 Wiki 问题。",
              "你必须先判断上下文是否足够；不足时生成更具体的本地检索 query；足够时输出最终答案。",
              "只能基于上下文回答，不得编造。答案用中文，关键事实后保留 [C1] 这样的引用。",
              "最近对话历史只用于理解代词、省略和追问，例如“他/这个/刚才那个/继续/具体比例”；不能把历史里的内容当成事实来源。",
              provenanceRequired
                ? "用户正在追问声明的外部出处。Wiki 条目或生成报告自身不是外部证据；仅当外部上下文直接支持核心声明时才可引用。主题相关但不支持具体结论的材料不得引用。"
                : "",
              "若问题涉及投资人、融资、招股书最早投资人或[编纂]前投资者，必须区分创始股东/创始人出资与外部机构投资者；上下文同时存在时要同时说明，并明确最早外部机构投资者。",
              "若上下文写明某主体是另一投资者的名义股东、代名人或 nominee，不得把名义主体当作最终投资人；应回答其背后的真实投资者名称。",
              "输出 JSON：status, queries, answer, citations。",
              "status 只能是 enough 或 search。queries 是字符串数组，最多 3 条。citations 是数组，每项至少包含 id，如 C1。",
              provenanceRequired
                ? "额外输出 provenanceStatus，只能是 supported、unverified 或 conflicting。没有直接外部证据时必须输出 unverified/conflicting 且 citations 为空。"
                : "",
              mode === "search" ? "当前还没有检索上下文。你必须先把用户问题扩展成适合本地全文/向量检索的 query，不要回答问题。" : "",
              mode === "final" ? "这是最后一轮，即使证据有限也要基于已有上下文回答；没有证据则明确说没有找到。" : ""
            ].filter(Boolean).join("\n")
          },
          {
            role: "user",
            content: [
              `问题：${question}`,
              formatConversationHistory(conversationHistory),
              "",
              "当前已检索上下文：",
              formatAgenticContexts(contexts)
            ].join("\n")
          }
    ],
    timeoutMs: 30000,
    appendAuditEvent,
    fetchImpl,
    recordUsage: recordTokenUsage,
    auditMeta,
    usage: { type: "问答", meta: auditMeta },
    httpErrorLabel: "DeepSeek",
    parseResponse: (payload) => normalizeAgenticDecision(
      parseJsonObject(payload.choices?.[0]?.message?.content || "")
    )
  });
  return execution.value;
}

function normalizeAgenticDecision(value) {
  const status = String(value?.status || "").toLowerCase() === "search" ? "search" : "enough";
  return {
    status,
    queries: normalizeAgenticQueries(value?.queries, ""),
    answer: String(value?.answer || "").trim(),
    citations: Array.isArray(value?.citations) ? value.citations : [],
    provenanceStatus: String(value?.provenanceStatus || "").trim().toLowerCase()
  };
}

function normalizeAgenticQueries(value, fallback) {
  const raw = Array.isArray(value) ? value : [];
  const queries = raw
    .map((item) => typeof item === "string" ? item : (item?.query || item?.text || ""))
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  return queries.length ? Array.from(new Set(queries)).slice(0, 3) : (fallback ? [fallback] : []);
}

function formatAgenticContexts(contexts) {
  if (!contexts?.length) return "（无上下文）";
  return contexts.map((item, index) => [
    `[C${index + 1}] 条目：${item.entryTitle}`,
    `来源：${item.sourceTitle || item.sourceId || "未知来源"}`,
    `证据类型：${item.sourceType || "unknown"}`,
    item.url ? `外部链接：${item.url}` : "",
    item.markdownPath ? `归档：${item.markdownPath}` : "",
    `内容：${String(item.text || "").slice(0, 1800)}`
  ].filter(Boolean).join("\n")).join("\n\n");
}

module.exports = {
  callAgenticQaModel,
  formatAgenticContexts,
  normalizeAgenticQueries,
  normalizeQueryKey
};
