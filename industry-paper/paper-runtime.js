"use strict";

const { createEntryPublishPort } = require("../entry/entry-publish-port.js");
const { createIndustryDocumentJobPayloadService } = require("../shared/industry-document-job-payload-service.js");
const { createPaperAcquisitionService } = require("../industry-paper/paper-acquisition-service.js");
const { createPaperAnalysisService } = require("../industry-paper/paper-analysis-service.js");
const { createPaperFinalizationService } = require("../industry-paper/paper-finalization-service.js");
const { createModelTextGenerationService } = require("../ai/public.js");
const { defaultStorePdf } = require("../industry-paper/paper-acquisition-file-utils.js");
const { createPaperMetadataService } = require("../industry-paper/paper-metadata-service.js");
const { createPaperPdfParserService } = require("../industry-paper/paper-pdf-parser-service.js");
const { createPaperDraftStorePort } = require("../industry-paper/paper-draft-store-port.js");
const { createPaperStorePort } = require("../industry-paper/paper-store-port.js");
const { createNoopPaperStore, createPaperWorkflowService } = require("../industry-paper/paper-workflow-service.js");
const { createLogger } = require("../shared/logger.js");

function createIndustryPaperRuntime({
  postgresWikiStore,
  documentExtractionService,
  openDeepResearchClient,
  draftStore = null,
  publishPort = null,
  appendAuditEvent,
  getModelConfig,
  signalWithTimeout
} = {}) {
  const paperStore = createPaperStoreAdapter(postgresWikiStore);
  const resolvedDraftStore = draftStore || createPaperDraftStorePort(postgresWikiStore);
  const resolvedPublishPort = publishPort || createEntryPublishPort();
  const analysisService = createPaperAnalysisService({
    openDeepResearchClient,
    appendAuditEvent
  });
  const textModelService = createModelTextGenerationService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    fetchImpl: globalThis.fetch.bind(globalThis)
  });
  const finalizationService = createPaperFinalizationService({
    textModelService,
    getModelRevision: () => {
      const config = getModelConfig?.() || {};
      return `${config.providerId || config.provider || "configured"}:${config.model || "unconfigured"}`;
    },
    appendAuditEvent
  });
  const workflowService = createPaperWorkflowService({
    acquisitionService: createPaperAcquisitionService({
      logger: createLogger({ name: "industry-paper" }),
      preferCurlForArxiv: true
    }),
    parserService: createPaperPdfParserService({ documentExtractionService }),
    metadataService: createPaperMetadataService(),
    analysisService,
    finalizationService,
    paperStore,
    draftStore: resolvedDraftStore,
    publishPort: resolvedPublishPort,
    wikiStore: postgresWikiStore,
    appendAuditEvent
  });
  const jobPayloadService = createIndustryDocumentJobPayloadService({
    archivePdf: defaultStorePdf
  });
  return {
    analysisService,
    jobPayloadService,
    paperStore,
    workflowService: { ...workflowService, jobPayloadService }
  };
}

function createPaperStoreAdapter(postgresWikiStore) {
  return createPaperStorePort(postgresWikiStore, { fallback: createNoopPaperStore() });
}

module.exports = { createIndustryPaperRuntime, createPaperStoreAdapter };
