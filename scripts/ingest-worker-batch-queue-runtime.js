"use strict";

const { buildBatchIngestQueueForServer } = require("../server/batch-ingest-bootstrap.js");

function createIngestWorkerBatchQueue({
  coreRuntime,
  services,
  vectorStore,
  wikiRepositoryV2,
  getRuntimeEnvValue
} = {}) {
  return buildBatchIngestQueueForServer({
    batchIngestQueueStore: coreRuntime.batchIngestQueueStore,
    postgresWikiStore: coreRuntime.postgresWikiStore,
    wikiRepositoryV2,
    ingestService: services.ingestService,
    vectorStore,
    appendAuditEvent: coreRuntime.appendAuditEvent,
    id: coreRuntime.id,
    now: coreRuntime.now,
    getRuntimeEnvValue
  });
}

module.exports = { createIngestWorkerBatchQueue };
