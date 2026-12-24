"use strict";

const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");

function createMonthlyFinancingReportEvidenceArtifact({
  reportId,
  title,
  inputRevision,
  digest = {},
  researchResult = {},
  collectedAt = new Date().toISOString(),
  designVersion,
  promptVersion,
  modelRevision
} = {}) {
  const events = Array.isArray(digest.allEvents) ? digest.allEvents : [];
  const researchSources = Array.isArray(researchResult.sources) ? researchResult.sources : [];
  const eventSources = events.flatMap(eventSourcesForBundle);
  const sources = [...researchSources, ...eventSources];
  const claims = events.map(eventClaim).filter(Boolean);
  const blockingIssues = Array.isArray(researchResult.quality?.factAudit?.blockingIssues)
    ? researchResult.quality.factAudit.blockingIssues
    : [];
  const conflicts = blockingIssues.map((issue, index) => ({
    id: issue.id || `monthly-report-blocker-${index + 1}`,
    field: issue.field || issue.section || "financing-fact",
    description: issue.message || issue.reason || String(issue),
    sourceIds: issue.sourceIds || [],
    status: "open"
  }));
  const auditAvailable = researchResult.quality?.factAudit?.available !== false;
  return createEvidenceBundleArtifact({
    inputRevision,
    collectedAt,
    subject: { kind: "financing-report", id: reportId, name: title },
    provenance: {
      producer: "monthly-financing-report",
      strategy: "structured-events-and-open-deep-research",
      providers: researchResult.threadId || researchSources.length ? ["open-deep-research"] : [],
      designVersion,
      promptVersion,
      modelRevision
    },
    sources,
    claims,
    conflicts,
    completeness: {
      status: conflicts.length ? "conflicted" : (sources.length ? "collected" : "partial"),
      gaps: [
        ...(!sources.length ? ["报告尚无可核验来源"] : []),
        ...(!auditAvailable ? ["事实审计暂不可用"] : [])
      ]
    },
    budget: { modelCalls: researchResult.threadId ? 1 : 0 }
  });
}

function createMonthlyFinancingReportEvidenceStage(defaults = {}) {
  return function runMonthlyFinancingReportEvidenceStage(charted = {}, audited = {}) {
    const evidence = createMonthlyFinancingReportEvidenceArtifact({
      ...defaults,
      title: defaults.title || charted.digest?.title,
      digest: charted.digest,
      researchResult: audited.researchResult
    });
    return { ...audited, evidenceBundle: evidence.bundle, evidenceArtifactRef: evidence.artifactRef };
  };
}

function eventSourcesForBundle(event = {}) {
  const urls = Array.isArray(event.sourceUrls) ? event.sourceUrls : [];
  return urls.map((url, index) => ({
    id: `financing-event:${event.id || event.companyId || event.companyName || "unknown"}:${index + 1}`,
    url,
    title: (Array.isArray(event.sourceTitles) ? event.sourceTitles[index] : "") || event.companyName || "融资事件来源",
    sourceType: "financing-event",
    sourceTrust: event.evidenceLevel || undefined
  }));
}

function eventClaim(event = {}) {
  const companyName = String(event.companyName || "").trim();
  const detail = [event.financingRound, event.amountText || event.amount, event.summary]
    .map((value) => String(value || "").trim()).filter(Boolean).join("；");
  if (!companyName && !detail) return null;
  return {
    id: event.id ? `financing-claim:${event.id}` : undefined,
    domain: "financing-event",
    text: [companyName, detail].filter(Boolean).join("："),
    sourceUrls: event.sourceUrls || [],
    confidence: event.evidenceLevel === "strong" ? 0.9 : event.evidenceLevel === "medium" ? 0.7 : 0.5
  };
}

module.exports = {
  createMonthlyFinancingReportEvidenceArtifact,
  createMonthlyFinancingReportEvidenceStage
};
