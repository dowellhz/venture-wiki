"use strict";

const { getRuntimeEnvValue, getModelConfig } = require("../shared/runtime-config.js");
const { createWikiSearchService } = require("../entry/wiki-search-service.js");
const { createEntryPublishPort } = require("../entry/entry-publish-port.js");
const { createPaperDraftStorePort } = require("../industry-paper/paper-draft-store-port.js");
const {
  createIndustryDocumentWorkflowRuntime
} = require("../industry-document/workflow-runtime-service.js");
const { createIngestWorkerRuntimeDeps } = require("./ingest-worker-runtime-deps.js");

async function createIndustryDocumentWorkerRuntime(options = {}) {
  const runtime = await createIngestWorkerRuntimeDeps(options);
  return extendIndustryDocumentWorkerRuntime(runtime);
}

function extendIndustryDocumentWorkerRuntime(runtime) {
  const wikiSearchService = createWikiSearchService({
    appendAuditEvent: runtime.appendAuditEvent,
    postgresWikiStore: runtime.postgresWikiStore,
    vectorStore: runtime.vectorStore,
    embeddingService: runtime.embeddingService
  });
  const draftStore = createPaperDraftStorePort(runtime.postgresWikiStore);
  const publishPort = createEntryPublishPort({
    approveDraft: runtime.entryWorkflowService?.approveDraft
      ? (...args) => runtime.entryWorkflowService.approveDraft(...args)
      : null
  });
  const workflowRuntime = createIndustryDocumentWorkflowRuntime({
    readRuntimeEnv: getRuntimeEnvValue,
    repository: runtime.postgresWikiStore,
    documentExtractionService: runtime.documentExtractionService,
    deepResearchClient: runtime.openDeepResearchClient,
    draftStore,
    publishPort,
    crawlerService: runtime.crawlerService,
    wikiSearchService,
    audit: runtime.appendAuditEvent,
    getModelConfig,
    signalWithTimeout: runtime.lifecycle.signalWithTimeout
  });
  return {
    ...runtime,
    ...workflowRuntime
  };
}

module.exports = {
  createIndustryDocumentWorkerRuntime,
  extendIndustryDocumentWorkerRuntime
};
