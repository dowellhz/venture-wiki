"use strict";

function createIndustryDocumentContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Industry document application module catalog is required");
  }
  const execute = (kind, name, message, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message,
    context
  });
  const paperWorkflowService = Object.freeze({
    createPaperAnalysis: (message, context) => execute(
      "command", "content-generation.industry-paper.create", message, context
    ),
    retryPaperAnalysis: (paperId, payload, context) => execute(
      "command", "content-generation.industry-paper.retry", { paperId, payload }, context
    ),
    readPaper: (paperId) => execute(
      "query", "content-generation.industry-paper.read", { paperId }
    ),
    isAnalysisReady: () => execute(
      "query", "content-generation.industry-paper.readiness", {}
    ),
    jobPayloadService: Object.freeze({
      prepare: (message) => execute(
        "command", "content-generation.industry-paper.prepare", message
      )
    })
  });
  const prospectusWorkflowService = Object.freeze({
    createProspectusAnalysis: (message, context) => execute(
      "command", "content-generation.industry-prospectus.create", message, context
    ),
    retryProspectusAnalysis: (prospectusId, payload, context) => execute(
      "command", "content-generation.industry-prospectus.retry", { prospectusId, payload }, context
    ),
    readProspectus: (prospectusId) => execute(
      "query", "content-generation.industry-prospectus.read", { prospectusId }
    ),
    jobPayloadService: Object.freeze({
      prepare: (message) => execute(
        "command", "content-generation.industry-prospectus.prepare", message
      )
    })
  });
  return Object.freeze({ paperWorkflowService, prospectusWorkflowService });
}

module.exports = { createIndustryDocumentContractAdapter };
