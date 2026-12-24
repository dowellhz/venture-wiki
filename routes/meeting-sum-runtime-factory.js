"use strict";

const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const {
  createMeetingSumAgenticResearchService
} = require("../meeting-sum/meeting-sum-agentic-research-service.js");
const { createMeetingSumDocumentSourceService } = require("../meeting-sum/meeting-sum-document-source-service.js");
const {
  createMeetingSumMaterialDigestService
} = require("../meeting-sum/meeting-sum-material-digest-service.js");
const { createMeetingSumModelService } = require("../meeting-sum/meeting-sum-model-service.js");
const { createMeetingSumPdfService } = require("../meeting-sum/meeting-sum-pdf-service.js");
const { createMeetingSumResearchService } = require("../meeting-sum/meeting-sum-research-service.js");
const { createMeetingSumService } = require("../meeting-sum/meeting-sum-service.js");
const { Result } = require("../shared/result.js");

function createMeetingSumRuntime({
  repository,
  documentExtractionService,
  crawlerService,
  openDeepResearchClient,
  appendAuditEvent,
  getModelConfig,
  signalWithTimeout,
  now = () => new Date().toISOString(),
  logger = null
} = {}) {
  if (!repository) return unavailableRuntime("meeting-sum requires PostgreSQL");
  if (!documentExtractionService?.extractFile) return unavailableRuntime("meeting-sum PDF extraction is unavailable");
  const structuredJsonModelService = createStructuredJsonModelService({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout
  });
  const modelService = createMeetingSumModelService({ structuredJsonModelService, now });
  const materialDigestService = createMeetingSumMaterialDigestService({
    structuredJsonModelService,
    now
  });
  const researchService = createMeetingSumResearchService({
    searchProvider: createMeetingSumSearchProvider(crawlerService),
    now
  });
  const agenticResearchService = createMeetingSumAgenticResearchService({
    openDeepResearchClient,
    pageFetcher: typeof crawlerService?.fetchPublicPage === "function"
      ? (url, context) => crawlerService.fetchPublicPage(url, context)
      : null,
    now
  });
  const service = createMeetingSumService({
    documentSourceService: createMeetingSumDocumentSourceService({
      documentExtractionService,
      now
    }),
    modelService,
    materialDigestService,
    researchService,
    agenticResearchService,
    repository,
    auditService: appendAuditEvent,
    logger,
    now
  });
  const pdfService = createMeetingSumPdfService({ now });
  return {
    available: true,
    generate: (input, context) => service.generate(input, context),
    read: (id) => repository.getLatest(id),
    readByRequestId: (requestId) => repository.getLatestByRequestId(requestId),
    listVersions: (id, options) => repository.listVersions(id, options),
    renderPdf: async (id) => {
      const report = await repository.getLatest(id);
      return report
        ? pdfService.renderReportPdf(report)
        : Result.fail("meeting-sum report not found");
    }
  };
}

function createMeetingSumSearchProvider(crawlerService) {
  if (typeof crawlerService?.fetchConfiguredSearchInfo !== "function") {
    return { collect: async () => Result.fail("configured company search is unavailable") };
  }
  return {
    collect: ({ subject, queries, signal }) => crawlerService.fetchConfiguredSearchInfo(subject, queries, {
      includeStartupSites: true,
      maxConcurrentQueries: 3,
      queryLimit: queries.length,
      minParsedTextLength: 160,
      signal
    })
  };
}

function unavailableRuntime(error) {
  return {
    available: false,
    generate: async () => Result.fail(error, { retryable: true }),
    read: async () => null,
    readByRequestId: async () => null,
    listVersions: async () => [],
    renderPdf: async () => Result.fail(error, { retryable: true })
  };
}

module.exports = {
  createMeetingSumRuntime,
  createMeetingSumSearchProvider
};
