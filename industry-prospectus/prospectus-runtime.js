"use strict";

const { createOdrSearchService, createModelTextGenerationService, createStructuredJsonModelService } = require("../ai/public.js");
const {
  createProspectusAcquisitionService,
  defaultStoreProspectusPdf
} = require("../industry-prospectus/prospectus-acquisition-service.js");
const {
  createProspectusCompanyIdentityResolutionService
} = require("../industry-prospectus/prospectus-company-identity-resolution-service.js");
const { createIndustryDocumentJobPayloadService } = require("../shared/industry-document-job-payload-service.js");
const { createProspectusAnalysisService } = require("../industry-prospectus/prospectus-analysis-service.js");
const { createProspectusExternalResearchService } = require("../industry-prospectus/prospectus-external-research-service.js");
const { createProspectusParserService } = require("../industry-prospectus/prospectus-parser-service.js");
const { createProspectusPdfExtractionService } = require("../industry-prospectus/prospectus-pdf-extraction-service.js");
const { createProspectusResearchDossierService } = require("../industry-prospectus/prospectus-research-dossier-service.js");
const { createProspectusResearchCheckpointService } = require("../industry-prospectus/prospectus-research-checkpoint-service.js");
const { createProspectusReportFactAuditService } = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const { createProspectusReportFactReconciliationService } = require("../industry-prospectus/prospectus-report-fact-reconciliation-service.js");
const { createProspectusReportGenerationService } = require("../industry-prospectus/prospectus-report-generation-service.js");
const { createProspectusFactLedgerService } = require("../industry-prospectus/prospectus-fact-ledger-service.js");
const { createProspectusStorePort, createNoopProspectusStore } = require("../industry-prospectus/prospectus-store-port.js");
const { createProspectusWorkflowService } = require("../industry-prospectus/prospectus-workflow-service.js");
const { createLogger } = require("../shared/logger.js");

function createIndustryProspectusRuntime({
  readRuntimeEnv,
  postgresWikiStore,
  documentExtractionService,
  openDeepResearchClient,
  crawlerService,
  wikiSearchService,
  draftStore,
  publishPort,
  appendAuditEvent,
  getModelConfig,
  signalWithTimeout
} = {}) {
  const prospectusStore = createProspectusStoreAdapter(postgresWikiStore);
  const prospectusPdfExtractionService = createProspectusPdfExtractionService({ readRuntimeEnv });
  const structuredJsonModelService = createStructuredJsonModelService({
    readRuntimeEnv,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout
  });
  const companyIdentityResolutionService = createProspectusCompanyIdentityResolutionService({
    structuredJsonModelService,
    appendAuditEvent
  });
  const textModelService = createModelTextGenerationService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    fetchImpl: globalThis.fetch.bind(globalThis)
  });
  const reportGenerationService = createProspectusReportGenerationService({
    textModelService,
    structuredJsonModelService,
    openDeepResearchClient,
    appendAuditEvent
  });
  const factLedgerService = createProspectusFactLedgerService();
  const researchDossierService = createProspectusResearchDossierService({
    structuredJsonModelService,
    factLedgerService
  });
  const researchCheckpointService = createProspectusResearchCheckpointService({
    prospectusStore
  });
  const factReconciliationService = createProspectusReportFactReconciliationService();
  const factAuditService = createProspectusReportFactAuditService({
    structuredJsonModelService,
    factReconciliationService,
    appendAuditEvent
  });
  const externalResearchService = createProspectusExternalResearchService({
    structuredJsonModelService,
    searchService: createOdrSearchService({ crawlerService, wikiSearchService }),
    appendAuditEvent
  });
  const workflowService = createProspectusWorkflowService({
    acquisitionService: createProspectusAcquisitionService({ logger: createLogger({ name: "industry-prospectus" }) }),
    parserService: createProspectusParserService({
      documentExtractionService,
      prospectusPdfExtractionService,
      companyIdentityResolutionService
    }),
    analysisService: createProspectusAnalysisService({
      openDeepResearchClient,
      reportGenerationService,
      externalResearchService,
      researchDossierService,
      researchCheckpointService,
      factAuditService,
      structuredJsonModelService,
      appendAuditEvent
    }),
    prospectusStore,
    draftStore,
    publishPort,
    wikiStore: postgresWikiStore,
    appendAuditEvent
  });
  const jobPayloadService = createIndustryDocumentJobPayloadService({
    archivePdf: defaultStoreProspectusPdf
  });
  return {
    jobPayloadService,
    prospectusStore,
    workflowService: { ...workflowService, jobPayloadService }
  };
}

function createProspectusStoreAdapter(postgresWikiStore) {
  return createProspectusStorePort(postgresWikiStore, { fallback: createNoopProspectusStore() });
}

module.exports = { createIndustryProspectusRuntime, createProspectusStoreAdapter };
