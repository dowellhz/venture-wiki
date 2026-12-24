"use strict";

const {
  createUsRadarCandidateNormalizerService
} = require("./ai/radar-candidate-normalizer-service.js");
const {
  createUsRadarDiscoveryEventExtractorService
} = require("./ai/discovery-event-extractor-service.js");
const {
  createUsCompanySourceCorrectionPlannerService
} = require("./source-correction-planner-service.js");

function createUsCompanyModelAnalysisCapabilities(deps = {}) {
  const candidateNormalizer = createUsRadarCandidateNormalizerService(deps);
  const eventExtractor = createUsRadarDiscoveryEventExtractorService(deps);
  const sourceCorrectionPlanner = createUsCompanySourceCorrectionPlannerService({
    structuredJsonModelService: deps.structuredJsonModelService
  });
  return Object.freeze({
    normalizeUsCompanyRadarCandidate: candidateNormalizer.normalizeUsCompanyRadarCandidate,
    extractUsCompanyDiscoveryEvent: eventExtractor.extractUsCompanyDiscoveryEvent,
    planUsCompanySourceCorrection: sourceCorrectionPlanner.planSourceCorrection
  });
}

module.exports = {
  createUsCompanyModelAnalysisCapabilities
};
