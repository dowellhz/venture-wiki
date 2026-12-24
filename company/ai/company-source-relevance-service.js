"use strict";

const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { executeCompanyModelRequest } = require("../../ai/public.js");
const { buildCompanyModelStageKey } = require("./company-model-stage-key.js");

function createCompanySourceRelevanceService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function classifyCompanySourcePages(company = {}, pages = [], context = {}) {
    const inputs = normalizePageInputs(pages);
    if (!inputs.length) return [];
    const config = getModelConfig(null, "main");
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if (!apiKey && config.requiresApiKey !== false) return [];
    const messages = buildCompanySourceRelevanceMessages(company, inputs);
    try {
      const auditMeta = { companyId: company.id || "", companyName: company.title || "", pages: inputs.length };
      const result = await executeCompanyModelRequest({
        config,
        apiKey,
        label: "公司来源主体相关性",
        operation: "company_source_relevance",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_SOURCE_RELEVANCE_TIMEOUT_MS") || 60000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "来源审校", meta: auditMeta },
        httpErrorLabel: "Company source relevance",
        parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
      }, buildCompanyModelStageKey("source-relevance:v1", messages), {
        inputRevisionData: { company, pages }
      });
      return normalizeCompanySourceRelevanceResult(result.value, inputs);
    } catch (error) {
      if (context.signal?.aborted || isAbortError?.(error)) throw error;
      if (error?.code === "MODEL_REQUEST_TIMEOUT") throw error;
      await audit.record("company.source_relevance.failed", {
        actor: context.actor || "公司来源审校",
        companyId: company.id || "",
        companyName: company.title || "",
        reason: error?.message || String(error)
      }).catch(() => {});
      return [];
    }
  }

  return { classifyCompanySourcePages };
}

function buildCompanySourceRelevanceMessages(company = {}, pages = []) {
  return [
    {
      role: "system",
      content: [
        "你负责判断每个网页是否属于指定公司主体。必须基于公司业务、产品、融资事件、管理团队和上下文做语义判断，不能只因同名词出现就判为相关。",
        "同名开源项目、GitHub 仓库、论文、软件包、另一家公司、品牌词、人物或无关行业页面必须判为不相关。",
        "公司官网产品页、公司新闻稿、可信媒体融资报道、投资机构被投企业页面和可核验工商页面可以判为相关。",
        "decision 只能是 same、different 或 unknown：same 表示同一主体，different 表示明确属于另一主体，unknown 表示证据不足。",
        "只能根据 page.text 中的网页正文判断；discoveryHint 只是抓取线索，不能作为 same 的依据。page.text 为空时必须输出 unknown。",
        "decision=same 时 evidenceQuote 必须逐字摘录 page.text 中能确认主体的片段；无法提供正文摘录时必须输出 unknown。",
        "decisionConfidence 表示你对上述判断本身的置信度，不是“属于目标公司的概率”。明确属于另一家公司时应输出 decision=different 且 decisionConfidence 较高；无法区分同名主体时必须输出 decision=unknown。",
        "输出 JSON：{\"reviews\":[{\"index\":0,\"decision\":\"same\",\"decisionConfidence\":0.0,\"reason\":\"\",\"matchedEntity\":\"\",\"evidenceQuote\":\"\"}]}。",
        "必须为输入中的每个 index 返回一条 review；decisionConfidence 为 0 到 1。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        company: {
          title: company.title || company.companyName || "",
          aliases: company.companyAliases || company.aliases || [],
          summary: clip(company.summary, 1000),
          coreBusiness: clip(company.sections?.核心业务 || company.sections?.产品与服务, 1400),
          financing: clip(`${company.sections?.本轮融资 || ""}\n${company.sections?.融资历史 || ""}`, 1400)
        },
        pages
      })
    }
  ];
}

function normalizePageInputs(pages = []) {
  return (Array.isArray(pages) ? pages : []).slice(0, 20).map((page, index) => ({
    index,
    url: String(page?.url || "").trim(),
    title: clip(page?.title, 300),
    text: clip(page?.rawText || page?.rawMarkdown || page?.text || page?.markdown, 2600),
    discoveryHint: clip(page?.searchSummary || page?.searchSnippet, 500)
  })).filter((page) => page.url || page.title || page.text || page.discoveryHint);
}

function normalizeCompanySourceRelevanceResult(payload = {}, inputs = []) {
  const inputIndexes = new Set(inputs.map((item) => item.index));
  const byIndex = new Map();
  for (const item of Array.isArray(payload.reviews) ? payload.reviews : []) {
    const index = Number(item?.index);
    if (!Number.isInteger(index) || !inputIndexes.has(index) || byIndex.has(index)) continue;
    const requestedSameEntity = normalizeSemanticDecision(item);
    const input = inputs.find((value) => value.index === index) || {};
    const evidenceQuote = clip(item.evidenceQuote || item.evidence_quote, 500);
    const sameEntity = requestedSameEntity === true && !quoteAppearsInText(evidenceQuote, input.text)
      ? null
      : requestedSameEntity;
    byIndex.set(index, {
      index,
      sameEntity,
      relevant: sameEntity,
      confidence: clampConfidence(
        item.decisionConfidence
        ?? item.decision_confidence
        ?? item.confidence
        ?? item.confidenceScore
        ?? item.confidence_score
        ?? item.score
      ),
      reason: clip(item.reason, 300),
      matchedEntity: clip(item.matchedEntity, 200),
      evidenceQuote
    });
  }
  return inputs.map((input) => byIndex.get(input.index) || {
    index: input.index,
    sameEntity: null,
    relevant: null,
    confidence: 0,
    reason: "模型未返回该页面判断",
    matchedEntity: "",
    evidenceQuote: ""
  });
}

function quoteAppearsInText(quote = "", text = "") {
  const normalizedQuote = String(quote || "").replace(/\s+/g, "").toLowerCase();
  const normalizedText = String(text || "").replace(/\s+/g, "").toLowerCase();
  return normalizedQuote.length >= 8 && normalizedText.includes(normalizedQuote);
}

function normalizeSemanticDecision(value = {}) {
  const decision = String(value.decision ?? value.entityDecision ?? value.entity_decision ?? "").trim().toLowerCase();
  if (["same", "same_entity", "relevant", "accepted"].includes(decision)) return true;
  if (["different", "different_entity", "irrelevant", "rejected"].includes(decision)) return false;
  if (["unknown", "uncertain", "insufficient"].includes(decision)) return null;
  return normalizeOptionalBoolean(
    value.sameEntity
    ?? value.same_entity
    ?? value.relevant
  );
}

function normalizeOptionalBoolean(value) {
  if (value === true || value === false) return value;
  const text = String(value ?? "").trim().toLowerCase();
  if (["true", "yes", "1"].includes(text)) return true;
  if (["false", "no", "0"].includes(text)) return false;
  return null;
}

function normalizeBoolean(value) {
  return normalizeOptionalBoolean(value) === true;
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function clip(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = {
  buildCompanySourceRelevanceMessages,
  createCompanySourceRelevanceService,
  normalizeBoolean,
  normalizeCompanySourceRelevanceResult,
  normalizePageInputs,
  normalizeSemanticDecision,
  quoteAppearsInText
};
