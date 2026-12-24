"use strict";

const {
  appendIndustryReferenceSectionFromSources,
  inspectIndustryReportQuality,
  normalizeIndustryReport
} = require("./industry-research-report-utils.js");
const { industryResearchPublicationDecision } = require("./industry-research-publication-policy.js");
const { appendFigureSection, mirrorRemoteFigures } = require("../shared/figure-extraction-service.js");

async function finalizeIndustryResearch({
  title,
  template,
  initialResult,
  activeResult,
  seedPages = [],
  planning,
  planningResult = {},
  hydratedResult = {},
  publicPages = [],
  reportIntegrity = {},
  factFindings = [],
  missingStructuredResearch = false,
  repair = {},
  generationWarnings = [],
  evidenceBundle = null,
  evidenceArtifactRef = null,
  fetchImpl,
  appendAuditEvent,
  prospectusQualityPolicy = null,
  context = {},
  now = () => new Date().toISOString()
} = {}) {
  const prepared = await prepareReport({
    title,
    template,
    activeResult,
    publicPages,
    prospectusQualityPolicy,
    fetchImpl,
    appendAuditEvent
  });
  const publicationDecision = industryResearchPublicationDecision({
    seedPages,
    publicPages,
    missingStructuredResearch,
    repair,
    quality: prepared.quality,
    reportIntegrity,
    relevanceError: hydratedResult.relevanceError,
    sectionCoverage: hydratedResult.sectionCoverage,
    factFindings
  });
  const warnings = [
    ...(planningResult.warning ? [planningResult.warning] : []),
    ...generationWarnings,
    ...publicationDecision.warnings
  ];
  reportFinalProgress({
    context,
    title,
    template,
    report: prepared.report,
    publicPages,
    publicationDecision,
    warnings
  });
  await recordFinalAudit({
    appendAuditEvent,
    title,
    template,
    initialResult,
    activeResult,
    publicPages,
    prepared,
    publicationDecision,
    warnings,
    repair
  });
  return buildResearchMaterial({
    title,
    template,
    initialResult,
    activeResult,
    seedPages,
    planning,
    planningResult,
    hydratedResult,
    publicPages,
    reportIntegrity,
    factFindings,
    repair,
    prepared,
    publicationDecision,
    warnings,
    evidenceBundle,
    evidenceArtifactRef,
    now
  });
}

async function prepareReport({
  title,
  template,
  activeResult,
  publicPages,
  prospectusQualityPolicy,
  fetchImpl,
  appendAuditEvent
} = {}) {
  const preparedQuality = await prepareReportQuality({
    title,
    template,
    activeResult,
    publicPages,
    prospectusQualityPolicy,
    appendAuditEvent
  });
  let report = preparedQuality.report;
  const mirroredFigures = await mirrorRemoteFigures(activeResult.figures, { fetchImpl });
  report = appendFigureSection(report, mirroredFigures.figures);
  return { report, quality: preparedQuality.quality, mirroredFigures };
}

async function prepareReportQuality({
  title,
  template,
  activeResult,
  publicPages,
  prospectusQualityPolicy = null,
  appendAuditEvent
} = {}) {
  let report = normalizeIndustryReport(title, activeResult.report);
  const qualityOptions = { prospectusQualityPolicy };
  let quality = inspectIndustryReportQuality(report, template.key, qualityOptions);
  if (!quality.ok && isReferenceQualityFailure(quality)) {
    const repairedReport = appendIndustryReferenceSectionFromSources(report, publicPages);
    if (repairedReport !== report) {
      report = repairedReport;
      quality = inspectIndustryReportQuality(report, template.key, qualityOptions);
      await appendAuditEvent?.("industry.research.references_repaired", {
        actor: "Open Deep Research",
        title,
        researchTemplate: template.key,
        sourceCount: publicPages.length
      });
    }
  }
  return { report, quality };
}

function reportFinalProgress({
  context,
  title,
  template,
  report,
  publicPages,
  publicationDecision,
  warnings
} = {}) {
  const { autoPublishEligible, blockingReasons } = publicationDecision;
  context.reportProgress?.({
    stage: "industry-report",
    stageIndex: 2,
    status: autoPublishEligible ? "success" : "warn",
    message: autoPublishEligible
      ? `「${title}」${template.label}报告已生成，正在写入 Wiki。`
      : `「${title}」${template.label}报告已生成，存在高风险阻断，正在保留为可见草稿。`,
    detail: [
      `报告长度：${report.length}`,
      `已抓取来源数量：${publicPages.length}`,
      ...(blockingReasons.length ? [`阻断：${blockingReasons.join("；")}`] : []),
      ...(warnings.length ? [`提示：${warnings.join("；")}`] : [])
    ].join("；")
  });
}

async function recordFinalAudit({
  appendAuditEvent,
  title,
  template,
  initialResult,
  activeResult,
  publicPages,
  prepared,
  publicationDecision,
  warnings,
  repair
} = {}) {
  await appendAuditEvent?.("industry.research.publish_decided", {
    actor: "行业研究发布策略",
    title,
    researchTemplate: template.key,
    autoPublishEligible: publicationDecision.autoPublishEligible,
    blockingReasons: publicationDecision.blockingReasons,
    warnings
  });
  await appendAuditEvent?.(
    publicationDecision.autoPublishEligible ? "industry.research.complete" : "industry.research.draft_preserved",
    {
      actor: "Open Deep Research",
      title,
      researchTemplate: template.key,
      threadId: activeResult.threadId || initialResult.threadId || "",
      assistantId: activeResult.assistantId || initialResult.assistantId || "",
      sourceCount: publicPages.length,
      figureCount: activeResult.figures?.length || 0,
      reportLength: prepared.report.length,
      autoPublishEligible: publicationDecision.autoPublishEligible,
      blockingReasons: publicationDecision.blockingReasons,
      warnings,
      repair: compactRepair(repair)
    }
  );
}

function buildResearchMaterial({
  title,
  template,
  initialResult,
  activeResult,
  seedPages,
  planning,
  planningResult,
  hydratedResult,
  publicPages,
  reportIntegrity,
  factFindings,
  repair,
  prepared,
  publicationDecision,
  warnings,
  evidenceBundle,
  evidenceArtifactRef,
  now
} = {}) {
  const threadId = activeResult.threadId || initialResult.threadId || "";
  const assistantId = activeResult.assistantId || initialResult.assistantId || "";
  const autoPublishEligible = publicationDecision.autoPublishEligible;
  return {
    title: `${title} ${template.label} Deep Research.md`,
    text: prepared.report,
    path: `open-deep-research://industry/${template.key}/${encodeURIComponent(title)}`,
    originalPath: threadId ? `open-deep-research-thread://${threadId}` : "",
    version: `open-deep-research:${now()}`,
    syncedAt: now(),
    sourceType: "Open Deep Research",
    channel: "行业 Deep Research",
    entryName: title,
    entryType: "行业",
    researchTemplate: template.key,
    renderMode: "markdown",
    publicPages,
    figures: prepared.mirroredFigures.figures,
    assets: prepared.mirroredFigures.assets,
    autoPublishEligible,
    requiresHumanReview: !autoPublishEligible,
    researchPlan: {
      engine: "open_deep_research",
      template: template.key,
      templateLabel: template.label,
      renderMode: "markdown",
      threadId,
      assistantId,
      sections: template.sections,
      planning,
      planningMode: planning.status,
      planningModel: planningResult.model || planning.model || "",
      planningDurationMs: planningResult.durationMs || planning.durationMs || 0,
      warnings,
      queryCoverage: queryCoverage(planning, activeResult),
      sourceCount: publicPages.length,
      seedSourceCount: seedPages.length,
      sourceFetchAttempts: hydratedResult.attempts || [],
      sourceFetchFailures: hydratedResult.failures || [],
      sourceRelevanceReviews: hydratedResult.relevanceReviews || [],
      sectionCoverage: hydratedResult.sectionCoverage || emptySectionCoverage(planning),
      factFindings,
      rejectedSourceCount: hydratedResult.rejectedPages?.length || 0,
      reportIntegrity,
      figureCount: prepared.mirroredFigures.figures.length,
      mirroredFigureCount: prepared.mirroredFigures.assets.length,
      quality: prepared.quality,
      qualityProfile: autoPublishEligible ? "industry_publish" : "layout_repair",
      autoPublishEligible,
      blockingReasons: publicationDecision.blockingReasons,
      evidenceMode: evidenceMode({ repair, initialResult, seedPages }),
      repair: compactRepair(repair)
    },
    sourcePriority: "deep-research",
    ...(evidenceBundle ? { evidenceBundle } : {}),
    ...(evidenceArtifactRef ? { evidenceArtifactRef } : {})
  };
}

function queryCoverage(planning, activeResult) {
  return {
    planned: planning.queryGroups?.length || 0,
    completed: Number(activeResult.execution?.successfulResearchCalls || 0),
    observable: Boolean(activeResult.execution?.observable),
    measurement: "research_tool_calls"
  };
}

function emptySectionCoverage(planning) {
  return {
    total: planning.sections?.length || 0,
    covered: 0,
    sections: []
  };
}

function evidenceMode({ repair, initialResult, seedPages }) {
  if (repair.ok) return "verified_source_repair";
  if (initialResult.execution?.successfulResearchCalls > 0) return "structured_research";
  return seedPages.length ? "verified_seed" : "unverified";
}

function compactRepair(repair = {}) {
  return {
    attempted: Boolean(repair.attempted),
    ok: Boolean(repair.ok),
    error: repair.error || "",
    threadId: repair.threadId || "",
    qualityPassed: typeof repair.qualityPassed === "boolean" ? repair.qualityPassed : null,
    remainingQualityReason: repair.remainingQualityReason || ""
  };
}

function isReferenceQualityFailure(quality = {}) {
  return quality.reason === "缺少参考来源章节" || quality.reason === "正式参考来源缺少 URL";
}

module.exports = {
  buildResearchMaterial,
  finalizeIndustryResearch,
  prepareReport,
  prepareReportQuality
};
