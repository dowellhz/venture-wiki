"use strict";

const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const {
  createUsCompanyProfileRefreshSearchPort
} = require("../crawler/us-company-profile-refresh-search-port.js");
const { createUsCompanyDiscoveryService } = require("./discovery-service.js");
const {
  createUsCompanyDiscoveryEntityResolutionService
} = require("./discovery-entity-resolution-service.js");
const {
  createUsCompanyDiscoveryEventProcessingService
} = require("./discovery-event-processing-service.js");
const {
  createUsCompanyDiscoveryEventRecorder
} = require("./discovery-event-recorder-service.js");
const {
  createUsCompanyDiscoveryQueryPlanningService
} = require("./discovery-query-planning-service.js");
const {
  createUsCompanyDiscoverySourceHealthService
} = require("./discovery-source-health-service.js");
const { createUsCompanyEnrichmentService } = require("./enrichment-service.js");
const {
  createUsCompanyDiscoveryEventModelRuntimeService
} = require("./discovery-event-model-runtime-service.js");
const { createUsCompanyRuntimeProfileService } = require("./profile-runtime-composition.js");
const { createUsCompanyManualEvidenceUrlService } = require("./manual-evidence-url-service.js");
const { createUsCompanyProfileSourceRefreshService } = require("./profile-source-refresh-service.js");
const { createUsCompanyProfileSourceCompletionService } = require("./profile-source-completion-service.js");

function createUsCompanyRadarRuntimeServices({
  searchPort = null,
  repository = null,
  modelAnalysisService = null,
  sourceProcessingService = null,
  appendAuditEvent = async () => {},
  discoveryOptions = {},
  enrichmentOptions = {}
} = {}) {
  const audit = { record: appendAuditEvent };
  const sourceProcessing = sourceProcessingService || createSourceProcessingService({
    repository
  });
  const discoveryEventModelRuntime = typeof repository?.commitDiscoveryEventModelExecution === "function"
    ? createUsCompanyDiscoveryEventModelRuntimeService({ store: repository })
    : null;
  const discoveryService = createUsCompanyDiscoveryService({
    ...discoveryOptions,
    searchPort,
    eventRecorder: createUsCompanyDiscoveryEventRecorder({
      eventStore: repository,
      audit
    }),
    eventProcessingService: createUsCompanyDiscoveryEventProcessingService({
      store: repository,
      extractor: bindOptional(modelAnalysisService, "extractUsCompanyDiscoveryEvent"),
      prepareModelExecution: discoveryEventModelRuntime?.prepare,
      entityResolver: createUsCompanyDiscoveryEntityResolutionService({
        readCompanies: () => repository?.readUsCompanyRecords?.() || [],
        readEntityCandidates: (identity) => (
          repository?.readDiscoveryEntityIdentityMatches?.(identity) || []
        )
      }),
      audit
    }),
    queryPlanningService: createUsCompanyDiscoveryQueryPlanningService({
      store: repository
    }),
    sourceHealthService: createUsCompanyDiscoverySourceHealthService({
      store: repository
    }),
    candidateNormalizer: bindOptional(modelAnalysisService, "normalizeUsCompanyRadarCandidate")
  });
  const enrichmentService = createUsCompanyEnrichmentService({
    ...enrichmentOptions,
    searchPort,
    sourceProcessingService: sourceProcessing,
    sourceCorrectionPlanner: bindOptional(modelAnalysisService, "planUsCompanySourceCorrection"),
    aiNormalizer: bindOptional(modelAnalysisService, "normalizeUsCompanyRadarCandidate")
  });
  return {
    discoveryService,
    enrichmentService,
    sourceProcessingService: sourceProcessing
  };
}

function bindOptional(service, method) {
  if (typeof service?.[method] !== "function") return null;
  return (...args) => service[method](...args);
}

function createUsCompanyAdminRuntimeServices({
  searchPort = null,
  crawlerService = null,
  profileRefreshSearchPort = null,
  repository = null,
  modelAnalysisService = null,
  sourceProcessingService = null,
  appendAuditEvent = async () => {},
  discoveryService = null,
  enrichmentService = null,
  profileService = null
} = {}) {
  const resolvedProfileRefreshSearchPort = profileRefreshSearchPort
    || createUsCompanyProfileRefreshSearchPort({ searchPort });
  const radarRuntime = discoveryService && enrichmentService
    ? { discoveryService, enrichmentService, sourceProcessingService }
    : createUsCompanyRadarRuntimeServices({
      searchPort, repository, modelAnalysisService, sourceProcessingService, appendAuditEvent
    });
  return {
    ...radarRuntime,
    profileService: profileService || createUsCompanyRuntimeProfileService({ appendAuditEvent }),
    profileSourceCompletionService: createUsCompanyProfileSourceCompletionService({
      sourceRefreshService: createUsCompanyProfileSourceRefreshService({
        searchPort: resolvedProfileRefreshSearchPort
      }),
      appendAuditEvent
    }),
    manualEvidenceUrlService: createUsCompanyManualEvidenceUrlService({ crawlerService })
  };
}

module.exports = { createUsCompanyAdminRuntimeServices, createUsCompanyRadarRuntimeServices };
