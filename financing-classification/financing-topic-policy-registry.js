"use strict";

const TAXONOMY_VERSION = "financing-topics-1";
const CLASSIFIER_VERSION = "financing-topic-classifier-1";
const DIRECTORY_MIN_CONFIDENCE = 0.8;
const STRUCTURED_MIN_CONFIDENCE = 0.9;

const AI_CATEGORY_LAYERS = Object.freeze(new Map([
  ["AI 与智能化/大模型", "model"],
  ["AI 与智能化/AI Infra", "infrastructure"],
  ["AI 与智能化/机器学习平台", "infrastructure"],
  ["AI 与智能化/AI Agent", "agent"],
  ["AI 与智能化/AI 应用", "application"],
  ["AI 与智能化/数据智能", "application"],
  ["AI 与智能化/AIGC", "application"],
  ["AI 与智能化/具身智能", "embodied"],
  ["半导体与硬件/AI 芯片", "infrastructure"],
  ["企业服务/企业 AI", "application"],
  ["汽车与出行/自动驾驶", "embodied"],
  ["医疗健康/AI 医疗", "application"],
  ["教育与人才/AI 教育", "application"],
  ["机器人/人形机器人", "embodied"],
  ["机器人/机器人操作系统", "embodied"]
]));

function createFinancingTopicPolicyRegistry() {
  function listTopics() {
    return ["ai", "healthcare"];
  }

  function readPolicy(topic) {
    const key = normalizeTopic(topic);
    return Object.freeze({
      topic: key,
      taxonomyVersion: TAXONOMY_VERSION,
      classifierVersion: CLASSIFIER_VERSION,
      directoryMinConfidence: DIRECTORY_MIN_CONFIDENCE,
      structuredMinConfidence: STRUCTURED_MIN_CONFIDENCE
    });
  }

  function resolveAuthoritative(event = {}, topic) {
    const key = normalizeTopic(topic);
    const topicEvidence = event.topicEvidence && typeof event.topicEvidence === "object" ? event.topicEvidence : {};
    const classification = topicEvidence.directoryClassification;
    const categories = Array.isArray(classification?.categories) ? classification.categories.filter(Boolean) : [];
    if (categories.length && ["manual", "ai"].includes(classification.method)) {
      const eligible = categories.filter((category) => (
        classification.method === "manual" || clampConfidence(category.confidence) >= DIRECTORY_MIN_CONFIDENCE
      ));
      if (eligible.length) return fromDirectoryCategories(event, key, classification.method, eligible);
    }
    const investmentField = normalizeCategoryPath(topicEvidence.investmentField);
    if (investmentField) return fromInvestmentField(event, key, investmentField);
    return null;
  }

  return { listTopics, readPolicy, resolveAuthoritative };
}

function fromDirectoryCategories(event, topic, method, categories) {
  const matching = categories.find((category) => matchesTopicCategory(topic, category));
  const primary = matching || categories[0];
  const confidence = method === "manual" ? 1 : clampConfidence(primary.confidence);
  const categoryPath = formatCategoryPath(primary);
  if (!matching) {
    return baseAssessment(event, topic, {
      decision: "excluded",
      confidence,
      method: "authoritative",
      primaryVertical: String(primary.level1 || "").trim(),
      reason: `权威目录分类为 ${categoryPath}，不属于${topicLabel(topic)}主营分类`,
      evidence: [categoryPath]
    });
  }
  return baseAssessment(event, topic, {
    decision: "included",
    confidence,
    method: "authoritative",
    primaryVertical: String(primary.level1 || "").trim(),
    layer: topic === "ai" ? AI_CATEGORY_LAYERS.get(categoryPath) || "application" : "",
    subSector: topic === "healthcare" ? healthcareSubSector(primary.level2) : "",
    reason: compact(primary.reason, 280) || `权威目录分类为 ${categoryPath}`,
    evidence: [categoryPath]
  });
}

function fromInvestmentField(event, topic, categoryPath) {
  const category = splitCategoryPath(categoryPath);
  const matched = matchesTopicCategory(topic, category);
  return baseAssessment(event, topic, {
    decision: matched ? "included" : "excluded",
    confidence: 0.9,
    method: "authoritative_field",
    primaryVertical: category.level1,
    layer: matched && topic === "ai" ? AI_CATEGORY_LAYERS.get(categoryPath) || "application" : "",
    subSector: matched && topic === "healthcare" ? healthcareSubSector(category.level2) : "",
    reason: matched
      ? `系统投资领域为 ${categoryPath}`
      : `系统投资领域为 ${categoryPath}，不属于${topicLabel(topic)}主营分类`,
    evidence: [categoryPath]
  });
}

function baseAssessment(event, topic, values = {}) {
  return {
    eventId: String(event.id || "").trim(),
    companyId: String(event.entryId || event.companyId || event.usCompanyId || "").trim(),
    companyName: String(event.companyName || event.displayName || "").trim(),
    topic,
    decision: values.decision,
    included: values.decision === "included",
    confidence: clampConfidence(values.confidence),
    primaryVertical: String(values.primaryVertical || "").trim(),
    layer: String(values.layer || "").trim(),
    subSector: String(values.subSector || "").trim(),
    method: String(values.method || "authoritative").trim(),
    reason: compact(values.reason, 280),
    evidence: Array.isArray(values.evidence) ? values.evidence : []
  };
}

function matchesTopicCategory(topic, category = {}) {
  const categoryPath = formatCategoryPath(category);
  if (topic === "ai") return AI_CATEGORY_LAYERS.has(categoryPath);
  return topic === "healthcare" && String(category.level1 || "").trim() === "医疗健康";
}

function normalizeTopic(topic) {
  const key = String(topic || "").trim().toLowerCase();
  if (!["ai", "healthcare"].includes(key)) throw new TypeError(`Unsupported financing topic: ${key || "empty"}`);
  return key;
}

function normalizeCategoryPath(value = "") {
  const match = String(value || "").replace(/\s+/g, " ").trim().match(/^([^/]+?)\s*\/\s*([^,，;；|]+)/u);
  if (!match) return "";
  const level1 = match[1].trim();
  const level2 = match[2].trim().replace(/\s+(?:CN|US)(?:\s.*)?$/iu, "");
  return `${level1}/${level2}`;
}

function splitCategoryPath(value = "") {
  const [level1 = "", level2 = ""] = String(value).split("/");
  return { level1: level1.trim(), level2: level2.trim() };
}

function formatCategoryPath(category = {}) {
  return `${String(category.level1 || "").trim()}/${String(category.level2 || "").trim()}`;
}

function healthcareSubSector(value = "") {
  const text = String(value || "").trim();
  return text ? `医疗健康 / ${text.replace(/^医疗健康\s*\/\s*/u, "")}` : "医疗健康 / 其他";
}

function topicLabel(topic) {
  return topic === "ai" ? " AI" : "医疗健康";
}

function compact(value = "", maxLength = 280) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  AI_CATEGORY_LAYERS,
  CLASSIFIER_VERSION,
  DIRECTORY_MIN_CONFIDENCE,
  STRUCTURED_MIN_CONFIDENCE,
  TAXONOMY_VERSION,
  createFinancingTopicPolicyRegistry,
  normalizeTopic
};
