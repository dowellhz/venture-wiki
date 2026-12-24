"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { normalizeTopic } = require("./financing-topic-policy-registry.js");

function createFinancingReportManifestService({
  assessmentService,
  manifestRepository = null,
  now = () => new Date().toISOString()
} = {}) {
  if (!assessmentService?.assessEvents) throw new TypeError("financing topic assessment service required");

  async function buildReportManifest({
    events = [],
    topic,
    reportKind = "weekly",
    from = "",
    to = "",
    context = {}
  } = {}) {
    const safeTopic = normalizeTopic(topic);
    const result = await assessmentService.assessEvents({ events, topics: [safeTopic], context });
    if (!result.ok) return result;
    const selectedEvents = result.selectedByTopic[safeTopic] || [];
    const assessments = result.assessments.filter((item) => item.topic === safeTopic);
    const revision = manifestRevision({ reportKind, topic: safeTopic, from, to, assessments });
    const generatedAt = now();
    const manifest = {
      id: `frm_${revision.slice(0, 32)}`,
      revision,
      reportKind: String(reportKind || "weekly").trim(),
      topic: safeTopic,
      from: String(from || "").trim(),
      to: String(to || "").trim(),
      inputCount: result.annotatedEvents.length,
      selectedCount: selectedEvents.length,
      uncertainCount: assessments.filter((item) => item.decision === "uncertain").length,
      eventIds: selectedEvents.map((event) => String(event.id)),
      assessments: assessments.map(projectManifestAssessment),
      warnings: result.warnings,
      generatedAt
    };
    const warnings = [...result.warnings];
    if (manifestRepository?.upsertReportManifest) {
      try {
        await manifestRepository.upsertReportManifest(manifest);
      } catch (error) {
        warnings.push(`报告 Manifest 保存失败，本次产物仍保留：${error.message || String(error)}`);
      }
    }
    return Result.ok({
      manifest: { ...manifest, warnings },
      events: selectedEvents,
      annotatedEvents: result.annotatedEvents,
      assessments,
      warnings,
      classifiedAt: result.assessedAt
    });
  }

  return { buildReportManifest };
}

function projectManifestAssessment(item = {}) {
  return {
    assessmentId: item.id || "",
    eventId: item.eventId || "",
    companyId: item.companyId || "",
    companyName: item.companyName || "",
    decision: item.decision || "uncertain",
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
    assessedAt: item.assessedAt || ""
  };
}

function manifestRevision(value = {}) {
  const normalized = {
    reportKind: String(value.reportKind || "").trim(),
    topic: String(value.topic || "").trim(),
    from: String(value.from || "").trim(),
    to: String(value.to || "").trim(),
    assessments: (Array.isArray(value.assessments) ? value.assessments : []).map((item) => ({
      eventId: item.eventId,
      decision: item.decision,
      sourceRevision: item.sourceRevision,
      taxonomyVersion: item.taxonomyVersion,
      classifierVersion: item.classifierVersion
    })).sort((a, b) => String(a.eventId).localeCompare(String(b.eventId)))
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

module.exports = {
  createFinancingReportManifestService,
  manifestRevision
};
