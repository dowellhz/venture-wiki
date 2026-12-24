"use strict";

const { Result } = require("../shared/result.js");
const {
  CLASSIFIER_VERSION,
  STRUCTURED_MIN_CONFIDENCE,
  normalizeTopic
} = require("./financing-topic-policy-registry.js");

function createFinancingTopicClassifierService({ structuredJsonModelService = null } = {}) {
  async function classify(events = [], topics = [], context = {}) {
    const safeEvents = (Array.isArray(events) ? events : []).filter((event) => event?.id);
    const safeTopics = Array.from(new Set((Array.isArray(topics) ? topics : []).map(normalizeTopic)));
    if (!safeEvents.length || !safeTopics.length) return Result.ok({ classifications: [] });
    if (!structuredJsonModelService?.generateJson) return Result.fail("结构化主题分类模型未配置");
    const generated = await structuredJsonModelService.generateJson({
      label: "融资事件统一主题分类",
      operation: "financing_topic_classification",
      checkpointVersion: `financing-topic-classification-v${CLASSIFIER_VERSION}`,
      prompt: buildFinancingTopicClassificationPrompt(safeEvents, safeTopics),
      timeoutMs: 90000,
      maxTokens: 8000,
      maxAttempts: 2,
      temperature: 0,
      usageType: "融资报告分类",
      auditMeta: { eventCount: safeEvents.length, topics: safeTopics, classifierVersion: CLASSIFIER_VERSION }
    }, context);
    if (!generated.ok) return Result.fail(generated.error || "融资主题分类失败");
    return Result.ok({
      classifications: normalizeStructuredClassifications(generated.value, safeEvents, safeTopics)
    });
  }

  return { classify };
}

function buildFinancingTopicClassificationPrompt(events = [], topics = []) {
  const payload = events.map((event) => ({
    eventId: event.id,
    companyName: event.companyName || event.displayName || "",
    region: event.region || "",
    industry: event.topicEvidence?.industry || event.industry || "",
    investmentField: event.topicEvidence?.investmentField || "",
    summary: event.topicEvidence?.summary || event.summary || "",
    business: event.topicEvidence?.business || event.business || "",
    sourceTitles: event.sourceTitles || []
  }));
  return [
    `对每个融资事件判断以下主营业务主题：${topics.join("、")}。`,
    "这是公司主营业务分类，不是关键词识别。普通软件、医疗、教育、汽车、消费、金融或制造公司仅在内部使用、接入、融合或宣传某项技术时，不应归入该主题。证据不足必须 decision=uncertain。",
    "AI 主题只包括主营产品或核心对外交付属于基础模型、训练/推理基础设施、AI 芯片、机器学习平台、AI Agent、AI 原生应用、AIGC、数据智能、具身智能、人形机器人或机器人操作系统的公司。layer 只能是 model、infrastructure、agent、application、embodied 或空。",
    "医疗主题只包括主营属于医疗服务、创新药、生物医药、生命科学工具、医疗器械、诊断、临床技术、数字医疗或医疗支付的公司。仅服务医院的通用 SaaS、工业生物、环境检测或健康营销不自动属于医疗。subSector 使用简短的“医疗健康 / 细分赛道”格式或空。",
    `included 只有在 confidence >= ${STRUCTURED_MIN_CONFIDENCE} 且有明确主营业务证据时成立；明确非主营使用 excluded；无法可靠判断使用 uncertain。`,
    "输出 JSON：{\"classifications\":[{\"eventId\":\"\",\"topic\":\"ai|healthcare\",\"decision\":\"included|excluded|uncertain\",\"confidence\":0.0,\"primaryVertical\":\"\",\"layer\":\"\",\"subSector\":\"\",\"reason\":\"简短中文主营判断\",\"evidence\":[\"输入中的业务证据\"]}]}。",
    "必须为每个 eventId 和每个请求主题返回且只返回一次，不要添加输入之外的公司。",
    "",
    JSON.stringify(payload)
  ].join("\n");
}

function normalizeStructuredClassifications(value = {}, events = [], topics = []) {
  const allowedIds = new Set(events.map((event) => String(event.id)));
  const allowedTopics = new Set(topics.map(normalizeTopic));
  const singleTopic = allowedTopics.size === 1 ? Array.from(allowedTopics)[0] : "";
  const seen = new Set();
  return (Array.isArray(value.classifications) ? value.classifications : []).map((item) => {
    const eventId = String(item?.eventId || "").trim();
    const topic = String(item?.topic || singleTopic).trim().toLowerCase();
    const key = `${eventId}:${topic}`;
    if (!allowedIds.has(eventId) || !allowedTopics.has(topic) || seen.has(key)) return null;
    seen.add(key);
    const confidence = clampConfidence(item?.confidence);
    let decision = ["included", "excluded", "uncertain"].includes(item?.decision)
      ? item.decision
      : item?.included === true ? "included" : item?.included === false ? "excluded" : "uncertain";
    if (decision === "included" && confidence < STRUCTURED_MIN_CONFIDENCE) decision = "uncertain";
    return {
      eventId,
      topic,
      decision,
      included: decision === "included",
      confidence,
      primaryVertical: compact(item?.primaryVertical, 80),
      layer: topic === "ai" ? normalizeLayer(item?.layer) : "",
      subSector: topic === "healthcare" ? normalizeSubSector(item?.subSector) : "",
      method: "structured_ai",
      reason: compact(item?.reason, 280) || defaultReason(decision),
      evidence: normalizeEvidence(item?.evidence)
    };
  }).filter(Boolean);
}

function normalizeLayer(value = "") {
  const layer = String(value || "").trim().toLowerCase();
  return ["model", "infrastructure", "agent", "application", "embodied"].includes(layer) ? layer : "";
}

function normalizeSubSector(value = "") {
  const text = compact(value, 100);
  if (!text) return "";
  return text.startsWith("医疗健康 / ") ? text : `医疗健康 / ${text.replace(/^医疗健康\s*\/\s*/u, "")}`;
}

function normalizeEvidence(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => compact(value, 180))
    .filter(Boolean))).slice(0, 6);
}

function defaultReason(decision) {
  if (decision === "included") return "结构化模型确认该主题是主营业务";
  if (decision === "excluded") return "结构化模型确认该主题不是主营业务";
  return "现有证据不足以可靠判断主营业务主题";
}

function compact(value = "", maxLength = 280) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  buildFinancingTopicClassificationPrompt,
  createFinancingTopicClassifierService,
  normalizeStructuredClassifications
};
