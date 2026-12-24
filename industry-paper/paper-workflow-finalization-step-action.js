"use strict";

const {
  normalizePaperAnalysisHeadings
} = require("./paper-analysis-report-builder.js");
const { inspectPaperAnalysisQuality } = require("./paper-quality-gate-service.js");

function createFinalizationAction({
  analysisService,
  finalizationService,
  repairReferencesBeforeQuality
}) {
  return async function finalization(workflowContext = {}) {
    const initial = await inspectAnalysisResult({
      workflowContext,
      result: researchResultFromContext(workflowContext),
      repairReferencesBeforeQuality,
      phase: "initial"
    });
    const completed = await finalizeOrRepairAnalysis({
      workflowContext,
      analysisService,
      finalizationService,
      initial,
      repairReferencesBeforeQuality
    });
    return {
      ...workflowContext,
      analysisGeneration: completed.generation,
      analysisReport: completed.report,
      quality: completed.quality
    };
  };
}

async function inspectAnalysisResult({
  workflowContext,
  result,
  repairReferencesBeforeQuality,
  phase
}) {
  const { paper, metadata, acquired } = workflowContext;
  const report = await repairReferencesBeforeQuality(
    normalizePaperAnalysisHeadings(result.report),
    {
      paper,
      metadata,
      source: acquired,
      extraSources: result.sources,
      context: workflowContext.jobContext,
      phase
    }
  );
  return {
    generation: buildAnalysisGeneration(result),
    report,
    quality: inspectPaperAnalysisQuality(report)
  };
}

async function finalizeOrRepairAnalysis({
  workflowContext,
  analysisService,
  finalizationService,
  initial,
  repairReferencesBeforeQuality
}) {
  const { payload = {}, paper, metadata, parsed, enriched = {} } = workflowContext;
  const useFinalizer = Boolean(finalizationService?.isEnabled?.());
  if (!useFinalizer && initial.quality.ok) return initial;
  if (!useFinalizer && typeof analysisService.repairPaperAnalysis !== "function") return initial;
  const research = researchResultFromContext(workflowContext);
  const repairInput = {
    paperId: paper?.id || "",
    industryTitle: resolveIndustryTitle(workflowContext),
    paperMetadata: metadata,
    parsedPaper: parsed,
    citationStatus: enriched.citationStatus,
    userFocus: payload.userFocus || "",
    draftReport: useFinalizer ? research.report : initial.report,
    researchSources: useFinalizer ? research.sources : [],
    quality: initial.quality
  };
  const generated = useFinalizer
    ? await finalizationService.finalizePaperAnalysis(repairInput, workflowContext.jobContext)
    : await analysisService.repairPaperAnalysis(repairInput, workflowContext.jobContext);
  if (!generated.ok) return initial;
  const inspected = await inspectAnalysisResult({
    workflowContext,
    result: { ...generated, sources: generated.sources || research.sources },
    repairReferencesBeforeQuality,
    phase: useFinalizer ? "finalization" : "repair"
  });
  return {
    ...inspected,
    generation: buildAnalysisGeneration(generated, initial.generation, useFinalizer)
  };
}

function researchResultFromContext(workflowContext = {}) {
  return {
    ...(workflowContext.analysisGeneration || {}),
    report: workflowContext.researchReport || "",
    sources: workflowContext.analysisSources || []
  };
}

function resolveIndustryTitle({ industryEntry = {}, payload = {} } = {}) {
  return industryEntry.title
    || industryEntry.name
    || payload.industryTitle
    || payload.industryName
    || "";
}

function buildAnalysisGeneration(result = {}, fallback = {}, finalized = false) {
  return {
    engine: result.engine || fallback.engine || "",
    model: result.model || fallback.model || "",
    threadId: result.threadId || fallback.threadId || "",
    assistantId: result.assistantId || fallback.assistantId || "",
    ...(finalized ? {
      researchEngine: fallback.engine || "",
      researchModel: fallback.model || "",
      researchThreadId: fallback.threadId || ""
    } : {})
  };
}

module.exports = { createFinalizationAction };
