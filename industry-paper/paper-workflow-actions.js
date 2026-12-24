"use strict";

const {
  createPaperWorkflowStepActions
} = require("./paper-workflow-step-actions.js");

function createPaperWorkflowActions({
  analysisService,
  finalizationService,
  metadataService,
  parserService,
  paperStore,
  resolveIndustryEntry,
  readEarlyCitationMetadata,
  acquirePaperPdf,
  updateStatus,
  repairReferencesBeforeQuality,
  writeDraft,
  publishDraft,
  failPaper,
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
  audit
} = {}) {
  const stopWithFailure = createFailureStopper(failPaper);
  return createPaperWorkflowStepActions({
    analysisService,
    finalizationService,
    metadataService,
    parserService,
    paperStore,
    resolveIndustryEntry,
    readEarlyCitationMetadata,
    acquirePaperPdf,
    updateStatus,
    repairReferencesBeforeQuality,
    writeDraft,
    publishDraft,
    stopWithFailure,
    now,
    id,
    audit
  });
}

function createFailureStopper(failPaper) {
  return async (workflowContext = {}, reason = "", failedStep = "") => {
    const failure = await failPaper(workflowContext.paper, reason, failedStep);
    return {
      ...workflowContext,
      shouldStop: true,
      failedStep: failedStep || workflowContext.currentStep || "",
      finalResult: failure
    };
  };
}

module.exports = {
  createPaperWorkflowActions
};
