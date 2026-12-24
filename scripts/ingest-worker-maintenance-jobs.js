"use strict";

const { runWebCorpusFrontierJob } = require("../crawler/web-corpus-frontier-job.js");
const { createEntryRegenerationPort } = require("../entry/entry-regeneration-port.js");
const { runKnowledgeGapResearchJob } = require("../qa/knowledge-gap-research-job.js");

function createWorkerMaintenanceJobs({
  crawlerService, webPageCorpusStore, entryWorkflowService, postgresWikiStore, appendAuditEvent, now
}) {
  const entryRegenerationPort = createEntryRegenerationPort({
    regenerateEntryDraft: entryWorkflowService?.regenerateEntryDraft
  });
  return {
    runWebCorpusFrontier(job, context) {
      return runWebCorpusFrontierJob({
        job, context, crawlerService, corpusStore: webPageCorpusStore, now
      });
    },
    runKnowledgeGapResearch(job, context) {
      return runKnowledgeGapResearchJob({
        job, context, entryRegenerationPort, repository: postgresWikiStore, appendAuditEvent, now
      });
    }
  };
}

module.exports = { createWorkerMaintenanceJobs };
