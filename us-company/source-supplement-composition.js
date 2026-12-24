"use strict";

const {
  createUsCompanyProfileRefreshSearchPort
} = require("../crawler/us-company-profile-refresh-search-port.js");
const { normalizeText } = require("./candidate-utils.js");
const { createCandidatePatchService } = require("./enrichment/candidate-patch-service.js");
const {
  createUsCompanyFieldEvidenceArbitrationService
} = require("./field-evidence-arbitration-service.js");
const {
  createUsCompanyProfileSourceCompletionService
} = require("./profile-source-completion-service.js");
const {
  createUsCompanyProfileSourceRefreshService
} = require("./profile-source-refresh-service.js");
const { createUsCompanySourceSupplementService } = require("./source-supplement-service.js");

function composeUsCompanySourceSupplementService({
  store,
  crawlerService,
  searchPort = null,
  profileRefreshSearchPort = null,
  modelAnalysisService,
  usCompanyProfileService,
  sourceProcessingService,
  appendAuditEvent,
  companyProfileV2Options,
  pipelineConfig
} = {}) {
  const resolvedProfileRefreshSearchPort = profileRefreshSearchPort
    || createUsCompanyProfileRefreshSearchPort({ searchPort });
  return createUsCompanySourceSupplementService({
    pipelineConfig,
    store,
    crawlerService,
    aiNormalizer: modelAnalysisService?.normalizeUsCompanyRadarCandidate
      ? (company, pages, context) => modelAnalysisService.normalizeUsCompanyRadarCandidate(company, pages, context)
      : null,
    profileService: usCompanyProfileService,
    profileSourceCompletionService: createUsCompanyProfileSourceCompletionService({
      sourceRefreshService: createUsCompanyProfileSourceRefreshService({
        searchPort: resolvedProfileRefreshSearchPort
      }),
      appendAuditEvent
    }),
    candidatePatchService: createCandidatePatchService({
      normalizeText,
      fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
    }),
    sourceProcessingService,
    checkpointStore: store,
    appendAuditEvent,
    companyProfileV2Options
  });
}

module.exports = { composeUsCompanySourceSupplementService };
