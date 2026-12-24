"use strict";

const { parseJsonObject } = require("../ai/public.js");
const { executeModelRequest } = require("../ai/public.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { runStructuredJsonModelCheckpoint } = require("../ai/public.js");
const { observeModelCall, recordModelResultWarnings, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { resolveModelRequestUrl } = require("../ai/public.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");

function createManualEvidenceAiEvaluator({ getModelConfig, appendAuditEvent = async () => {}, fetchImpl = (...args) => fetch(...args), now = () => new Date().toISOString(), recordUsage = recordTokenUsage } = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function evaluate(candidate = {}, pages = [], config = {}, context = {}) {
    const callContext = { ...context, modelCallWarnings: [] };
    const modelConfig = getModelConfig?.();
    try {
      const auditMeta = { companyName: candidate.companyName || "", sourceCount: pages.length };
      const messages = buildEvidenceEvaluationMessages(candidate, pages);
      const endpoint = resolveModelRequestUrl(modelConfig || {});
      const parameters = { temperature: 0, maxTokens: 2400, responseFormat: { type: "json_object" },
        outputTokenLimit: context.modelCallOutputTokenLimit };
      const result = await runStructuredJsonModelCheckpoint({ context: callContext, config: { ...modelConfig, baseUrl: endpoint },
        request: { operation: "financing_radar_manual_evidence_evaluation", checkpointVersion: "manual-evidence-evaluation-v1" },
        messages, parameters, run: async (executionContext, confirmResult) => {
          if (!modelConfig?.baseUrl || (!modelConfig.apiKey && modelConfig.requiresApiKey !== false)) throw new Error("结构化证据评估模型未配置");
          const execution = await executeModelRequest({
        config: modelConfig,
        apiKey: modelConfig.apiKey || "",
        label: "手工证据评估",
        operation: "financing_radar_manual_evidence_evaluation",
        messages,
        maxTokens: parameters.maxTokens,
        context: executionContext,
        modelRequestUrl: () => endpoint,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Math.max(3000, Number(config.manualEvidenceEvaluationTimeoutMs || 20000)),
        maxAttempts: Math.max(1, Number(config.manualEvidenceEvaluationMaxAttempts || 2)),
        retryDelayMs: 500,
        appendAuditEvent,
        fetchImpl,
        recordUsage,
        auditMeta,
        usage: { type: "融资雷达证据评估", meta: auditMeta },
        httpErrorLabel: "手工证据评估",
        preserveResultOnConfirmationFailure: true,
        beforeSuccessSettlement: confirmResult
          ? ({ payload, value }) => confirmResult({ value, model: modelConfig.model || "", usage: payload.usage || {} })
          : undefined,
        parseResponse: (payload) => normalizeEvidenceEvaluation(
          parseJsonObject(payload.choices?.[0]?.message?.content || "{}"),
          pages,
          { model: modelConfig.model, evaluatedAt: now() }
        )
          });
          recordModelResultWarnings(executionContext, execution);
          return { value: execution.value, model: modelConfig.model || "", usage: execution.payload.usage || {} };
        }
      });
      const evaluation = result.value;
      await observeModelCall(callContext, "MANUAL_EVIDENCE_AUDIT_UNCONFIRMED", () => audit.record("financing.radar.manual_evidence_evaluation", { actor: "融资雷达证据评估", companyName: candidate.companyName || "", ready: evaluation.ready, missing: evaluation.missing, sourceUrls: evaluation.supportingSourceUrls, confidence: evaluation.confidence, model: evaluation.model }));
      return withWarnings(evaluation, callContext);
    } catch (error) {
      if (context.signal?.aborted || error.name === "AbortError") throw error;
      const message = error?.message || String(error);
      await observeModelCall(callContext, "MANUAL_EVIDENCE_FAILURE_AUDIT_UNCONFIRMED", () => audit.record("financing.radar.manual_evidence_evaluation.failed", { actor: "融资雷达证据评估", companyName: candidate.companyName || "", reason: message }));
      return withWarnings({ ...failedEvaluation(message, now()), code: error.code || "MANUAL_EVIDENCE_EVALUATION_FAILED" }, callContext);
    } finally { recordModelCallWarnings(context, callContext.modelCallWarnings); }
  }
  return { evaluate };
}

function withWarnings(value, context) {
  return context.modelCallWarnings.length ? { ...value, modelCallWarnings: structuredClone(context.modelCallWarnings) } : value;
}

function buildEvidenceEvaluationMessages(candidate = {}, pages = []) {
  const evidence = pages.map((page, index) => [`来源 ${index + 1}`, `URL: ${page.url || ""}`, `标题: ${page.title || ""}`, `正文: ${compact(page.text, 10000)}`].join("\n")).join("\n\n");
  return [{ role: "system", content: [
    "你负责判断用户补充的网页证据是否足以支持融资雷达公司入库。只能依据给出的网页正文，不得补充外部知识。",
    "分别判断目标主体一致性、公司主营业务定义，以及融资日期、轮次、金额、投资方四类事实；不同事实可以由不同来源共同支持。",
    "如果来源包含同一公司的多次融资，financingFacts 只返回日期最新的一次已完成融资；历史轮次可作为业务证据，但不得覆盖最新融资字段。",
    "导航、登录、验证码、请稍候、招聘页壳和没有目标主体事实的页面必须标记为不可用。业务定义允许任意自然语序，不能要求固定句式。",
    "ready 仅在主体一致、业务定义有明确证据、且融资四类事实至少两类有证据时为 true。每条事实必须给出简短原文证据和 URL。",
    "输出 JSON：{\"companyMatch\":true,\"businessDefinition\":{\"supported\":true,\"fact\":\"\",\"evidence\":\"\",\"sourceUrl\":\"\"},\"financingFacts\":{\"date\":{\"supported\":false,\"value\":\"\",\"evidence\":\"\",\"sourceUrl\":\"\"},\"round\":{},\"amount\":{},\"investors\":{}},\"usableSourceUrls\":[],\"rejectedSources\":[{\"url\":\"\",\"reason\":\"\"}],\"missing\":[],\"confidence\":0.0,\"ready\":false}"
  ].join("\n") }, { role: "user", content: [
    `目标公司：${compact(candidate.companyName, 120)}`, `候选融资日期：${compact(candidate.financingDate, 80)}`, `候选轮次：${compact(candidate.round, 80)}`,
    `候选金额：${compact(candidate.amount, 80)}`, `候选投资方：${compact(candidate.investors, 300)}`, "", evidence
  ].join("\n") }];
}

function normalizeEvidenceEvaluation(value = {}, pages = [], meta = {}) {
  const allowedUrls = new Set(pages.map((page) => String(page.url || "")).filter(Boolean));
  const fact = (input = {}) => ({ supported: input.supported === true, value: compact(input.value, 500), evidence: compact(input.evidence, 800), sourceUrl: allowedUrls.has(String(input.sourceUrl || "")) ? String(input.sourceUrl) : "" });
  const businessDefinition = { supported: value.businessDefinition?.supported === true, fact: compact(value.businessDefinition?.fact, 800), evidence: compact(value.businessDefinition?.evidence, 800), sourceUrl: allowedUrls.has(String(value.businessDefinition?.sourceUrl || "")) ? String(value.businessDefinition.sourceUrl) : "" };
  const financingFacts = { date: fact(value.financingFacts?.date), round: fact(value.financingFacts?.round), amount: fact(value.financingFacts?.amount), investors: fact(value.financingFacts?.investors) };
  const financingFactCount = Object.values(financingFacts).filter((item) => item.supported && item.evidence && item.sourceUrl).length;
  const companyMatch = value.companyMatch === true;
  const hasBusinessDefinition = businessDefinition.supported && Boolean(businessDefinition.evidence && businessDefinition.sourceUrl);
  const ready = companyMatch && hasBusinessDefinition && financingFactCount >= 2;
  const supportingSourceUrls = Array.from(new Set([
    businessDefinition.sourceUrl,
    ...Object.values(financingFacts).filter((item) => item.supported && item.evidence).map((item) => item.sourceUrl)
  ].filter((url) => allowedUrls.has(String(url)))));
  const missing = Array.from(new Set([...(!companyMatch ? ["目标主体一致性"] : []), ...(!hasBusinessDefinition ? ["公司业务定义"] : []), ...(financingFactCount < 2 ? ["至少两类融资事实"] : []), ...(Array.isArray(value.missing) ? value.missing.map((item) => compact(item, 120)) : [])].filter(Boolean)));
  return { version: 1, status: "succeeded", method: "ai", model: meta.model || "", evaluatedAt: meta.evaluatedAt || "", companyMatch, businessDefinition, financingFacts, financingFactCount, supportingSourceUrls, rejectedSources: normalizeRejectedSources(value.rejectedSources, allowedUrls), missing, confidence: clampConfidence(value.confidence), ready };
}

function normalizeRejectedSources(items, allowedUrls) {
  return (Array.isArray(items) ? items : []).map((item) => ({ url: allowedUrls.has(String(item?.url || "")) ? String(item.url) : "", reason: compact(item?.reason, 240) })).filter((item) => item.url && item.reason);
}

function failedEvaluation(error, evaluatedAt) {
  return { version: 1, status: "failed", method: "ai", model: "", evaluatedAt, ready: false, companyMatch: false, businessDefinition: { supported: false, fact: "", evidence: "", sourceUrl: "" }, financingFacts: {}, financingFactCount: 0, supportingSourceUrls: [], rejectedSources: [], missing: ["结构化证据评估未完成"], confidence: 0, error: compact(error, 500) };
}

function compact(value, maxLength) { return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength); }
function clampConfidence(value) { const number = Number(value); return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0; }

module.exports = { buildEvidenceEvaluationMessages, createManualEvidenceAiEvaluator, normalizeEvidenceEvaluation };
