"use strict";

const {
  AI_CATEGORY_LAYERS,
  DIRECTORY_MIN_CONFIDENCE,
  createFinancingTopicPolicyRegistry
} = require("../financing-classification/financing-topic-policy-registry.js");
const {
  buildFinancingTopicClassificationPrompt,
  normalizeStructuredClassifications: normalizeUnifiedClassifications
} = require("../financing-classification/financing-topic-classifier-service.js");
const {
  createFinancingTopicAssessmentService
} = require("../financing-classification/financing-topic-assessment-service.js");

const MIN_AI_CONFIDENCE = DIRECTORY_MIN_CONFIDENCE;

function createWeeklyAiEventClassificationService({
  structuredJsonModelService = null,
  assessmentRepository = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const service = createFinancingTopicAssessmentService({
    structuredJsonModelService,
    assessmentRepository,
    appendAuditEvent,
    now
  });

  async function classifyEvents(events = [], context = {}) {
    const result = await service.assessEvents({ events, topics: ["ai"], context });
    if (!result.ok) return result;
    return {
      ...result,
      events: result.selectedByTopic.ai || [],
      classifiedAt: result.assessedAt
    };
  }

  return { classifyEvents };
}

function classifyAuthoritativeEvidence(event = {}) {
  return createFinancingTopicPolicyRegistry().resolveAuthoritative(event, "ai");
}

function buildWeeklyAiEventClassificationPrompt(events = []) {
  return buildFinancingTopicClassificationPrompt(events, ["ai"]);
}

function normalizeStructuredClassifications(value = {}, events = []) {
  const upgraded = {
    classifications: (Array.isArray(value.classifications) ? value.classifications : []).map((item) => ({
      ...item,
      topic: "ai",
      decision: item.decision || (item.included === true ? "included" : "excluded")
    }))
  };
  return normalizeUnifiedClassifications(upgraded, events, ["ai"]);
}

module.exports = {
  AI_CATEGORY_LAYERS,
  MIN_AI_CONFIDENCE,
  buildWeeklyAiEventClassificationPrompt,
  classifyAuthoritativeEvidence,
  createWeeklyAiEventClassificationService,
  normalizeStructuredClassifications
};
