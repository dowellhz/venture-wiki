const { createPostgresBatchIngestQueueStore } = require("../storage/jobs/batch-ingest-queue-store.js");
const { createBatchIngestQueue } = require("../ingest/batch-ingest-queue.js");
const { createBatchIngestEntryVersionService } = require("../ingest/batch-ingest-entry-version-service.js");
const { createBatchIngestVectorCleanupService } = require("../ingest/batch-ingest-vector-cleanup-service.js");

function buildBatchIngestQueueForServer({
  batchIngestQueueStore = null,
  postgresWikiStore,
  wikiRepositoryV2,
  ingestService,
  vectorStore,
  appendAuditEvent,
  id,
  now,
  getRuntimeEnvValue
}) {
  return createBatchIngestQueue({
    batchIngestQueueStore: batchIngestQueueStore
      || createPostgresBatchIngestQueueStore({ postgresWikiStore }),
    entryVersionService: createBatchIngestEntryVersionService({ postgresWikiStore, wikiRepositoryV2, appendAuditEvent }),
    vectorCleanupService: createBatchIngestVectorCleanupService({ postgresWikiStore, wikiRepositoryV2, vectorStore }),
    ingestService,
    appendAuditEvent,
    id,
    now,
    itemTimeoutMs: Number(getRuntimeEnvValue("BATCH_INGEST_ITEM_TIMEOUT_MS") || 20 * 60 * 1000),
    maxAttempts: Number(getRuntimeEnvValue("BATCH_INGEST_MAX_ATTEMPTS") || 2)
  });
}

module.exports = {
  buildBatchIngestQueueForServer
};
