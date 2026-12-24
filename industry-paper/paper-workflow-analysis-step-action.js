"use strict";

function createAnalysisAction({
  analysisService,
  updateStatus,
  stopWithFailure
}) {
  return async function analysis(workflowContext = {}) {
    const {
      payload = {},
      paper,
      industryEntry = {},
      metadata,
      parsed,
      enriched = {}
    } = workflowContext;
    await updateStatus(paper, "analyzing");
    const industryTitle = industryEntry.title
      || industryEntry.name
      || payload.industryTitle
      || payload.industryName
      || "";
    const analysisResult = await analysisService.analyzePaper({
      paperId: paper?.id || "",
      industryTitle,
      paperMetadata: metadata,
      parsedPaper: parsed,
      citationStatus: enriched.citationStatus,
      userFocus: payload.userFocus || ""
    }, workflowContext.jobContext);
    if (!analysisResult.ok) {
      return stopWithFailure(workflowContext, analysisResult.error, "paper-analysis");
    }
    return {
      ...workflowContext,
      researchReport: analysisResult.report,
      analysisSources: analysisResult.sources || [],
      analysisGeneration: buildAnalysisGeneration(analysisResult)
    };
  };
}

function buildAnalysisGeneration(result = {}) {
  return {
    engine: result.engine || "",
    model: result.model || "",
    threadId: result.threadId || "",
    assistantId: result.assistantId || ""
  };
}

module.exports = {
  createAnalysisAction
};
