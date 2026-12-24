"use strict";

function buildTopicClassificationSummary(result = null, inputEvents = []) {
  const assessments = Array.isArray(result?.assessments) ? result.assessments : [];
  return {
    inputCount: inputEvents.length,
    selectedCount: Array.isArray(result?.events) ? result.events.length : 0,
    excludedCount: Math.max(0, inputEvents.length - (result?.events?.length || 0)),
    authoritativeCount: assessments.filter((item) => String(item.method || "").startsWith("authoritative") && item.included).length,
    structuredAiCount: assessments.filter((item) => item.method === "structured_ai" && item.included).length,
    uncertainCount: assessments.filter((item) => item.decision === "uncertain").length,
    warnings: result?.ok === false
      ? [result.error || "主题分类失败"]
      : (Array.isArray(result?.warnings) ? result.warnings : []),
    classifiedAt: result?.classifiedAt || ""
  };
}

async function classifyReportEvents({ classifier, legacyAiClassifier, events, topic, reportKind, from, to, context }) {
  if (topic === "ai" && legacyAiClassifier?.classifyEvents) {
    const result = await legacyAiClassifier.classifyEvents(events, context);
    return {
      ...result,
      manifest: result.manifest || buildLegacyManifest({ result, events, topic, reportKind, from, to })
    };
  }
  return classifier.buildReportManifest({ events, topic, reportKind, from, to, context });
}

function topicForVariant(variant) {
  return ["ai", "healthcare"].includes(variant) ? variant : "";
}

function projectManifestMetadata(manifest = null) {
  if (!manifest) return null;
  return {
    id: manifest.id || "",
    revision: manifest.revision || "",
    topic: manifest.topic || "",
    reportKind: manifest.reportKind || "",
    selectedCount: Number(manifest.selectedCount || 0),
    uncertainCount: Number(manifest.uncertainCount || 0),
    generatedAt: manifest.generatedAt || ""
  };
}

function buildLegacyManifest({ result = {}, events = [], topic, reportKind, from, to }) {
  return {
    id: "",
    revision: "legacy",
    reportKind,
    topic,
    from,
    to,
    inputCount: events.length,
    selectedCount: Array.isArray(result.events) ? result.events.length : 0,
    uncertainCount: 0,
    eventIds: (result.events || []).map((event) => event.id),
    assessments: [],
    warnings: result.warnings || [],
    generatedAt: result.classifiedAt || ""
  };
}

function buildFailedManifest({ topic, reportKind, from, to, error }) {
  return {
    id: "",
    revision: "",
    reportKind,
    topic,
    from,
    to,
    inputCount: 0,
    selectedCount: 0,
    uncertainCount: 0,
    eventIds: [],
    assessments: [],
    warnings: [String(error || "主题分类失败")],
    generatedAt: ""
  };
}

module.exports = {
  buildFailedManifest,
  buildTopicClassificationSummary,
  classifyReportEvents,
  projectManifestMetadata,
  topicForVariant
};
