"use strict";

const {
  createIndustryPaperRuntime
} = require("../industry-paper/paper-runtime.js");
const {
  createIndustryProspectusRuntime
} = require("../industry-prospectus/prospectus-runtime.js");

function createIndustryDocumentWorkflowRuntime({
  readRuntimeEnv,
  repository,
  documentExtractionService,
  deepResearchClient,
  draftStore,
  publishPort,
  crawlerService,
  wikiSearchService,
  audit = async () => {},
  getModelConfig,
  signalWithTimeout
} = {}) {
  const paperRuntime = createIndustryPaperRuntime({
    postgresWikiStore: repository,
    documentExtractionService,
    openDeepResearchClient: deepResearchClient,
    draftStore,
    publishPort,
    appendAuditEvent: audit,
    getModelConfig,
    signalWithTimeout
  });
  const prospectusRuntime = createIndustryProspectusRuntime({
    readRuntimeEnv,
    postgresWikiStore: repository,
    documentExtractionService,
    openDeepResearchClient: deepResearchClient,
    crawlerService,
    wikiSearchService,
    draftStore,
    publishPort,
    appendAuditEvent: audit,
    getModelConfig,
    signalWithTimeout
  });
  return {
    paperRuntime,
    paperWorkflowService: paperRuntime.workflowService,
    prospectusRuntime,
    prospectusWorkflowService: prospectusRuntime.workflowService
  };
}

module.exports = { createIndustryDocumentWorkflowRuntime };
