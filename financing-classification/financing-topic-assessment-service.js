"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createFinancingTopicPolicyRegistry,
  normalizeTopic
} = require("./financing-topic-policy-registry.js");
const {
  createFinancingTopicClassifierService
} = require("./financing-topic-classifier-service.js");
const {
  createFinancingTopicAssessmentStateMachine
} = require("./financing-topic-assessment-state-machine.js");

const CLASSIFICATION_BATCH_SIZE = 40;

function createFinancingTopicAssessmentService({
  assessmentRepository = null,
  topicPolicyRegistry = createFinancingTopicPolicyRegistry(),
  classifierService = null,
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const classifier = classifierService || createFinancingTopicClassifierService({ structuredJsonModelService });
  const stateMachine = createFinancingTopicAssessmentStateMachine({ now });
  const audit = createAuditRecorder(appendAuditEvent);

  async function assessEvents({ events = [], topics = [], context = {} } = {}) {
    const input = uniqueEvents(events);
    const safeTopics = Array.from(new Set((Array.isArray(topics) ? topics : []).map(normalizeTopic)));
    if (!safeTopics.length) return Result.fail("融资主题分类至少需要一个 topic");
    const warnings = [];
    const existing = await readExisting(input, safeTopics, warnings);
    const assessments = [];
    const pendingByTopic = new Map(safeTopics.map((topic) => [topic, []]));

    for (const event of input) {
      for (const topic of safeTopics) {
        const policy = topicPolicyRegistry.readPolicy(topic);
        const sourceRevision = buildFinancingTopicSourceRevision(event);
        const cached = existing.get(assessmentKey(event.id, topic));
        if (isReusableAssessment(cached, { sourceRevision, policy })) {
          assessments.push({ ...cached, reused: true });
          continue;
        }
        const base = createAssessmentBase(event, policy, sourceRevision, now());
        const authoritative = topicPolicyRegistry.resolveAuthoritative(event, topic);
        if (authoritative) {
          assessments.push(applyCandidate(base, authoritative, stateMachine));
        } else {
          pendingByTopic.get(topic).push({ event, base });
        }
      }
    }

    for (const topic of safeTopics) {
      const pending = pendingByTopic.get(topic) || [];
      if (!pending.length) continue;
      for (const batch of chunk(pending, CLASSIFICATION_BATCH_SIZE)) {
        const result = await classifier.classify(batch.map((item) => item.event), [topic], context);
        const classified = new Map((result.classifications || []).map((item) => [item.eventId, item]));
        if (!result.ok) warnings.push(`${topicLabel(topic)}结构化分类不可用：${result.error}`);
        for (const item of batch) {
          const candidate = classified.get(String(item.event.id)) || {
            decision: "uncertain",
            confidence: 0,
            method: "unresolved",
            reason: result.ok ? "结构化模型未返回该事件的主题判断" : "分类服务不可用且没有同修订有效快照",
            evidence: []
          };
          assessments.push(applyCandidate(item.base, candidate, stateMachine));
        }
      }
    }

    await persistAssessments(assessments.filter((item) => !item.reused), warnings);
    const annotatedEvents = annotateEvents(input, assessments, safeTopics);
    const selectedByTopic = Object.fromEntries(safeTopics.map((topic) => [
      topic,
      annotatedEvents.filter((event) => event.topicClassifications?.[topic]?.included)
    ]));
    await audit.record("financing_topic.assessed", {
      actor: "financing-classification",
      inputCount: input.length,
      topics: safeTopics,
      includedCount: assessments.filter((item) => item.decision === "included").length,
      excludedCount: assessments.filter((item) => item.decision === "excluded").length,
      uncertainCount: assessments.filter((item) => item.decision === "uncertain").length,
      reusedCount: assessments.filter((item) => item.reused).length,
      warnings
    }).catch(() => {});
    return Result.ok({
      assessments,
      annotatedEvents,
      selectedByTopic,
      warnings,
      assessedAt: now()
    });
  }

  async function readExisting(events, topics, warnings) {
    if (!assessmentRepository?.readCurrentAssessments || !events.length) return new Map();
    try {
      const rows = await assessmentRepository.readCurrentAssessments({
        eventIds: events.map((event) => String(event.id)),
        topics
      });
      return new Map((Array.isArray(rows) ? rows : []).map((item) => [assessmentKey(item.eventId, item.topic), item]));
    } catch (error) {
      warnings.push(`分类快照读取失败，已继续内存分类：${error.message || String(error)}`);
      return new Map();
    }
  }

  async function persistAssessments(assessments, warnings) {
    if (!assessmentRepository?.upsertAssessments || !assessments.length) return;
    try {
      await assessmentRepository.upsertAssessments(assessments);
    } catch (error) {
      warnings.push(`分类快照保存失败，本次报告仍保留结果：${error.message || String(error)}`);
    }
  }

  return { assessEvents };
}

function createAssessmentBase(event, policy, sourceRevision, assessedAt) {
  return {
    id: assessmentId(event.id, policy.topic, sourceRevision, policy),
    eventId: String(event.id || "").trim(),
    companyId: String(event.entryId || event.companyId || event.usCompanyId || "").trim(),
    companyName: String(event.companyName || event.displayName || "").trim(),
    topic: policy.topic,
    decision: "uncertain",
    included: false,
    primaryVertical: "",
    layer: "",
    subSector: "",
    method: "unresolved",
    confidence: 0,
    reason: "",
    evidence: [],
    sourceRevision,
    taxonomyVersion: policy.taxonomyVersion,
    classifierVersion: policy.classifierVersion,
    requiresManualReview: false,
    assessedAt
  };
}

function applyCandidate(base, candidate, stateMachine) {
  const decision = String(candidate.decision || (candidate.included ? "included" : "excluded"));
  const type = decision === "included" ? "include" : decision === "excluded" ? "exclude" : "defer";
  return stateMachine.transition({
    ...base,
    primaryVertical: String(candidate.primaryVertical || "").trim(),
    layer: String(candidate.layer || "").trim(),
    subSector: String(candidate.subSector || "").trim()
  }, {
    type,
    confidence: candidate.confidence,
    method: candidate.method,
    reason: candidate.reason,
    evidence: candidate.evidence,
    requiresManualReview: candidate.requiresManualReview,
    assessedAt: base.assessedAt
  });
}

function annotateEvents(events, assessments, topics) {
  const byKey = new Map(assessments.map((item) => [assessmentKey(item.eventId, item.topic), projectAssessment(item)]));
  return events.map((event) => {
    const classifications = { ...(event.topicClassifications || {}) };
    for (const topic of topics) classifications[topic] = byKey.get(assessmentKey(event.id, topic));
    return {
      ...event,
      topicClassifications: classifications,
      ...(topics.length === 1 ? { topicClassification: classifications[topics[0]] } : {})
    };
  });
}

function projectAssessment(item = {}) {
  return {
    assessmentId: item.id || "",
    topic: item.topic || "",
    decision: item.decision || "uncertain",
    included: item.decision === "included",
    confidence: Number(item.confidence || 0),
    primaryVertical: item.primaryVertical || "",
    layer: item.layer || "",
    subSector: item.subSector || "",
    method: item.method || "unresolved",
    reason: item.reason || "",
    evidence: Array.isArray(item.evidence) ? item.evidence : [],
    sourceRevision: item.sourceRevision || "",
    taxonomyVersion: item.taxonomyVersion || "",
    classifierVersion: item.classifierVersion || "",
    requiresManualReview: Boolean(item.requiresManualReview),
    assessedAt: item.assessedAt || ""
  };
}

function buildFinancingTopicSourceRevision(event = {}) {
  return stableHash({
    eventId: String(event.id || "").trim(),
    companyId: String(event.entryId || event.companyId || event.usCompanyId || "").trim(),
    companyName: String(event.companyName || event.displayName || "").trim(),
    topicEvidence: event.topicEvidence || {},
    industry: event.industry || "",
    category: event.category || "",
    sector: event.sector || "",
    tags: event.tags || [],
    summary: event.summary || "",
    business: event.business || "",
    sourceTitles: event.sourceTitles || []
  });
}

function isReusableAssessment(item, { sourceRevision, policy }) {
  return Boolean(
    item
    && item.sourceRevision === sourceRevision
    && item.taxonomyVersion === policy.taxonomyVersion
    && item.classifierVersion === policy.classifierVersion
    && ["included", "excluded"].includes(item.decision)
  );
}

function uniqueEvents(events = []) {
  const seen = new Set();
  return (Array.isArray(events) ? events : []).filter((event) => {
    const id = String(event?.id || "").trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function chunk(items = [], size = CLASSIFICATION_BATCH_SIZE) {
  const batches = [];
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
  return batches;
}

function assessmentKey(eventId, topic) {
  return `${String(eventId || "").trim()}:${String(topic || "").trim()}`;
}

function assessmentId(eventId, topic, sourceRevision, policy) {
  return `fta_${stableHash({ eventId, topic, sourceRevision, taxonomyVersion: policy.taxonomyVersion, classifierVersion: policy.classifierVersion }).slice(0, 32)}`;
}

function stableHash(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

function stableSerialize(value) {
  return JSON.stringify(normalizeValue(value));
}

function normalizeValue(value) {
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((result, key) => {
    if (value[key] !== undefined) result[key] = normalizeValue(value[key]);
    return result;
  }, {});
}

function topicLabel(topic) {
  return topic === "ai" ? "AI " : "医疗";
}

module.exports = {
  buildFinancingTopicSourceRevision,
  CLASSIFICATION_BATCH_SIZE,
  createFinancingTopicAssessmentService,
  projectAssessment,
  stableSerialize
};
