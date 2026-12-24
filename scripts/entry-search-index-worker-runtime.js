"use strict";

const {
  createEntrySearchDocumentDistillerService
} = require("../ai/entry-search-document-distiller-service.js");
const { createContentRelationService } = require("../content-relation/content-relation-service.js");
const {
  createPostgresContentRelationRepository
} = require("../storage/postgres/content-relation/postgres-content-relation-repository.js");
const {
  createEntrySearchIndexCompletionService
} = require("../entry/entry-search-index-completion-service.js");
const { createEntrySearchIndexService } = require("../entry/entry-search-index-service.js");

function createEntrySearchIndexWorkerRuntime({
  readRuntimeEnv,
  appendAuditEvent,
  contentRelationConfig,
  embeddingService,
  getModelConfig,
  now,
  postgresWikiStore,
  contentRelationRepository = null,
  signalWithTimeout,
  vectorStore,
  createCompletionService = createEntrySearchIndexCompletionService,
  createIndexService = createEntrySearchIndexService,
  createRelationRepository = createPostgresContentRelationRepository,
  createRelationService = createContentRelationService,
  createSearchDocumentDistiller = createEntrySearchDocumentDistillerService
} = {}) {
  const searchDocumentDistiller = createSearchDocumentDistiller({
    readRuntimeEnv,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout
  });
  const entrySearchIndexService = createIndexService({
    vectorStore,
    embeddingService,
    readEntryById: (entryId) => postgresWikiStore.readEntryById(entryId),
    updateEntrySearchDocument: postgresWikiStore.updateEntrySearchDocument
      ? (entryId, artifact, options) => postgresWikiStore.updateEntrySearchDocument(entryId, artifact, options)
      : null,
    distillSearchDocument: (entry, context) => (
      searchDocumentDistiller.distillSearchDocument(entry, context)
    ),
    resolveDistillationIdentity: () => searchDocumentDistiller.resolveIdentity(),
    appendAuditEvent,
    now
  });
  const relationRepository = contentRelationRepository
    || createRelationRepository({ postgresWikiStore });
  const contentRelationService = createRelationService({
    postgresWikiStore,
    repository: relationRepository,
    now,
    config: contentRelationConfig,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout
  });
  const entrySearchIndexCompletionService = createCompletionService({
    contentRelationService,
    appendAuditEvent
  });
  return {
    entrySearchIndexCompletionService,
    entrySearchIndexService
  };
}

module.exports = { createEntrySearchIndexWorkerRuntime };
