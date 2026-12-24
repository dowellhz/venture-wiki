const {
  INDUSTRY_RESEARCH_SECTIONS,
  INDUSTRY_RESEARCH_TEMPLATES,
  resolveIndustryResearchTemplate
} = require("./industry-research-templates.js");
const {
  normalizeIndustryReport,
  appendIndustryReferenceSectionFromSources,
  inspectIndustryReportQuality,
  normalizeIndustryResearchSources,
  normalizeMarkdownReportLayout,
  normalizeMarkdownMathBlocks,
  normalizeReferenceSectionLineBreaks,
  extractUrlsFromText
} = require("./industry-research-report-utils.js");
const {
  normalizedReportIntegrity
} = require("./industry-research-publication-policy.js");
const { verifiedIndustryResearchPages } = require("./industry-research-source-candidates.js");
const {
  buildIndustryResearchPrompt,
  formatSeedEvidencePrompt
} = require("./industry-research-prompt-service.js");
const {
  runIndustryResearchGenerationPipeline,
  runIndustryResearchRepairStep
} = require("./industry-research-pipeline.js");
const {
  finalizeIndustryResearch,
  prepareReportQuality
} = require("./industry-research-finalize-service.js");
const {
  buildInterruptedIndustryResearchMaterial
} = require("./industry-research-interrupted-material-builder.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");
function createIndustryResearchService({
  openDeepResearchClient,
  researchPlanService = null,
  researchSourceService = null,
  prospectusQualityPolicy = null,
  fetchImpl,
  appendAuditEvent,
  normalizeWikiText = (value) => String(value || ""),
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return Boolean(openDeepResearchClient?.isEnabled?.());
  }

  async function researchIndustry(entryName, context = {}) {
    const title = normalizeWikiText(String(entryName || ""), { singleLine: true }).trim();
    const template = resolveIndustryResearchTemplate(context.researchTemplate);
    if (!title) throw new Error("行业条目名称不能为空");
    let generated;
    try {
      if (!isEnabled()) throw new Error("Open Deep Research 未启用，无法自动研究行业条目");
      generated = await runIndustryResearchGenerationPipeline({
        title,
        template,
        researchRequirements: context.researchRequirements,
        researchPlanService,
        researchSourceService,
        openDeepResearchClient,
        context,
        now,
        appendAuditEvent
      });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      const material = buildInterruptedIndustryResearchMaterial({
        title,
        template,
        researchRequirements: context.researchRequirements,
        error,
        pipelineState: error.pipelineState,
        checkpoint: context.checkpointData?.openDeepResearch,
        now
      });
      context.reportProgress?.({
        stage: "industry-report",
        stageIndex: 2,
        status: "warn",
        message: `「${title}」研究暂时中断，已保留可见草稿并等待自动恢复。`,
        detail: material.researchPlan.blockingReasons.join("；")
      });
      await appendAuditEvent?.("industry.research.interrupted_draft_preserved", {
        actor: "行业研究自动保稿",
        title,
        researchTemplate: template.key,
        step: error.pipelineStep || "generate",
        reason: error.message || String(error),
        threadId: material.researchPlan.threadId || "",
        runId: material.researchPlan.openDeepResearch?.runId || ""
      });
      return material;
    }
    const { planningResult, seedPages, seedWarning, result } = generated;
    const planning = planningResult.plan;
    let activeResult = result;
    let hydratedResult = generated.hydratedResult;
    let publicPages = verifiedIndustryResearchPages(hydratedResult.pages);
    let reportIntegrity = normalizedReportIntegrity(hydratedResult.reportIntegrity, result.report);
    let factFindings = Array.isArray(hydratedResult.factFindings) ? hydratedResult.factFindings : [];
    const missingStructuredResearch = !seedPages.length
      && result.execution?.observable
      && result.execution.successfulResearchCalls === 0;
    let preparedQuality = await prepareReportQuality({
      title,
      template,
      activeResult,
      publicPages,
      prospectusQualityPolicy
    });
    let repair = {
      attempted: false,
      ok: false,
      error: "",
      threadId: "",
      qualityPassed: null,
      remainingQualityReason: ""
    };
    const repairReasons = [
      ...(missingStructuredResearch ? ["Open Deep Research 未形成结构化研究记录"] : []),
      ...(reportIntegrity.blocking
        ? (reportIntegrity.findings.length
            ? reportIntegrity.findings.map((finding) => `${finding.section || "报告"}：${finding.reason || finding.code}`)
            : [reportIntegrity.reason || "报告完整性审计未通过"])
        : []),
      ...factFindings
        .filter((finding) => finding.severity === "critical" || finding.severity === "high")
        .map((finding) => `${finding.section || "高风险事实"}：${finding.reason || finding.code}；原文：${finding.quote}`),
      ...qualityRepairReasons(preparedQuality.quality, template)
    ];
    const hasHighRiskFactFinding = factFindings.some((finding) => (
      finding.severity === "critical" || finding.severity === "high"
    ));
    const hasRepairableContentCorruption = reportIntegrity.findings?.some((finding) => (
      finding.code === "corrupted_unicode"
    ));
    if (repairReasons.length && (
      publicPages.length
      || hasHighRiskFactFinding
      || hasRepairableContentCorruption
      || !preparedQuality.quality.ok
    )) {
      const repaired = await runIndustryResearchRepairStep({
        openDeepResearchClient,
        researchSourceService,
        title,
        template,
        researchRequirements: context.researchRequirements,
        planning,
        repairReasons,
        repairFindings: factFindings,
        publicPages,
        currentReport: preparedQuality.report,
        context,
        appendAuditEvent
      });
      repair = {
        ...repaired.repair,
        remainingQualityReason: !preparedQuality.quality.ok ? preparedQuality.quality.reason : ""
      };
      if (repaired.ok && repair.ok) {
        activeResult = repaired.result;
        hydratedResult = repaired.hydratedResult;
        publicPages = verifiedIndustryResearchPages(hydratedResult.pages);
        reportIntegrity = normalizedReportIntegrity(hydratedResult.reportIntegrity, activeResult.report);
        factFindings = Array.isArray(hydratedResult.factFindings) ? hydratedResult.factFindings : [];
        preparedQuality = await prepareReportQuality({
          title,
          template,
          activeResult,
          publicPages,
          prospectusQualityPolicy
        });
        repair = {
          ...repair,
          qualityPassed: preparedQuality.quality.ok,
          remainingQualityReason: preparedQuality.quality.ok ? "" : preparedQuality.quality.reason
        };
        await appendAuditEvent?.("industry.research.repair_quality_checked", {
          actor: "行业研究质量门",
          title,
          researchTemplate: template.key,
          passed: preparedQuality.quality.ok,
          reason: preparedQuality.quality.reason || "",
          repairThreadId: repair.threadId || ""
        });
      }
    }
    const finalEvidenceArtifact = buildFinalIndustryEvidenceArtifact({
      generated,
      title,
      publicPages,
      factFindings,
      hydratedResult,
      repair,
      now
    });
    return finalizeIndustryResearch({
      title,
      template,
      initialResult: result,
      activeResult,
      seedPages,
      planning,
      planningResult,
      hydratedResult,
      publicPages,
      reportIntegrity,
      factFindings,
      missingStructuredResearch,
      repair,
      generationWarnings: seedWarning ? [seedWarning] : [],
      evidenceBundle: finalEvidenceArtifact.bundle,
      evidenceArtifactRef: finalEvidenceArtifact.artifactRef,
      fetchImpl,
      appendAuditEvent,
      prospectusQualityPolicy,
      context,
      now
    });
  }

  return { isEnabled, researchIndustry, buildIndustryResearchPrompt };
}

function buildFinalIndustryEvidenceArtifact({
  generated = {}, title, publicPages = [], factFindings = [], hydratedResult = {}, repair = {}, now
}) {
  const initial = generated.evidenceBundle || {};
  return createEvidenceBundleArtifact({
    bundleId: initial.bundleId,
    artifactRevision: repair.ok ? 2 : 1,
    inputRevision: initial.inputRevision || "",
    collectedAt: now(),
    subject: initial.subject || { kind: "industry", name: title },
    provenance: initial.provenance || {
      producer: "industry-report",
      strategy: "open-deep-research",
      providers: ["local-open-deep-research", "configured-search"],
      designVersion: "industry-research-pipeline-v2"
    },
    sources: publicPages,
    conflicts: factFindings.filter((finding) => (
      finding.severity === "critical" || finding.severity === "high"
    )),
    completeness: {
      status: publicPages.length ? "collected" : "partial",
      gaps: (hydratedResult.failures || []).map((failure) => failure.error).filter(Boolean)
    },
    budget: { modelCalls: repair.attempted ? 2 : 1 }
  });
}

function qualityRepairReasons(quality = {}, template = {}) {
  if (quality.ok) return [];
  const presentSections = new Set(Array.isArray(quality.presentSections) ? quality.presentSections : []);
  const missingSections = (Array.isArray(template.sections) ? template.sections : [])
    .filter((section) => !presentSections.has(section));
  const missingDetail = missingSections.length ? `；缺失栏目：${missingSections.join("、")}` : "";
  return [`报告结构质量：${quality.reason || "未通过质量门"}${missingDetail}`];
}

module.exports = {
  INDUSTRY_RESEARCH_SECTIONS,
  INDUSTRY_RESEARCH_TEMPLATES,
  createIndustryResearchService,
  buildIndustryResearchPrompt,
  formatSeedEvidencePrompt,
  normalizeIndustryReport,
  appendIndustryReferenceSectionFromSources,
  inspectIndustryReportQuality,
  resolveIndustryResearchTemplate,
  normalizeIndustryResearchSources,
  normalizeMarkdownReportLayout,
  normalizeMarkdownMathBlocks,
  normalizeReferenceSectionLineBreaks,
  extractUrlsFromText
};
