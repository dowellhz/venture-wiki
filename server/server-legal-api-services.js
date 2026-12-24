"use strict";

const { createFileLegalDocumentStore } = require("../legal-document/legal-document-file-store.js");
const { createLegalDocumentService } = require("../legal-document/legal-document-service.js");
const { createLegalModelAnswerer } = require("../legal-document/legal-model-answerer.js");
const { createLegalWebEvidenceService } = require("../legal-document/legal-web-evidence-service.js");
const { getModelConfig } = require("../shared/runtime-config.js");

function registerLegalApiServices(container, {
  appendAuditEvent,
  paths
} = {}) {
  return container.register("legalDocumentService", ({
    crawlerService,
    documentExtractionService,
    embeddingRagService,
    legalDocumentStore,
    rerankerService
  }) => createLegalDocumentService({
    store: legalDocumentStore || createFileLegalDocumentStore({ rootDir: paths.rootDir }),
    documentExtractionService,
    legalModelAnswerer: createLegalModelAnswerer({ getModelConfig, appendAuditEvent }),
    embeddingService: embeddingRagService,
    rerankerService,
    webEvidenceService: createLegalWebEvidenceService({ crawlerService })
  }), [
    "crawlerService",
    "documentExtractionService",
    "embeddingRagService",
    "legalDocumentStore",
    "rerankerService"
  ]);
}

module.exports = { registerLegalApiServices };
