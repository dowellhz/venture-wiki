"use strict";

const {
  inspectProspectusAnalysisQuality,
  inspectProspectusResearchDossier
} = require("./prospectus-analysis-quality-service.js");
const {
  inspectProspectusAiHypothesisAppendix,
  sanitizeProspectusAiHypothesisAppendix
} = require("./prospectus-ai-hypothesis-service.js");
const {
  evaluateProspectusPublication
} = require("./prospectus-review-disposition-service.js");
const {
  prepareProspectusApprovalContent
} = require("./prospectus-approval-content-service.js");

function createProspectusReportQualityPolicy() {
  return Object.freeze({
    inspect: inspectProspectusAnalysisQuality
  });
}

module.exports = {
  createProspectusReportQualityPolicy,
  evaluateProspectusPublication,
  inspectProspectusAiHypothesisAppendix,
  inspectProspectusAnalysisQuality,
  inspectProspectusResearchDossier,
  prepareProspectusApprovalContent,
  sanitizeProspectusAiHypothesisAppendix
};
