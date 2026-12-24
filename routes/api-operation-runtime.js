"use strict";

const { createCache } = require("../shared/cache.js");
const {
  createOperationRunProjectionService
} = require("../operations/operation-run-projection-service.js");
const {
  createOperationRunCommandService
} = require("../operations/operation-run-command-service.js");

function createApiOperationRuntime({
  getJobStatus,
  cancelJob,
  postgresWikiStore,
  wikiLintService,
  financingRadarAdminService,
  batchIngestQueue,
  contentRelationService
} = {}) {
  const operationRunService = createOperationRunProjectionService({
    readJobStatus: getJobStatus,
    readLintStatus: wikiLintService?.readStatus || postgresWikiStore?.readLintStatus,
    readRadarStatus: financingRadarAdminService?.getStatus,
    readUsCompanyRadarRuns: postgresWikiStore?.readRecentUsCompanyRadarRuns,
    readBatchIngestStatus: batchIngestQueue?.listRecentBatches,
    readRelationTasks: contentRelationService?.isEnabled?.() === false
      ? null
      : contentRelationService?.listProjectionTasks,
    sourceCache: createCache({
      ttlMs: 1000,
      maxSize: 32,
      name: "operation-run-projection"
    })
  });
  const operationRunCommandService = createOperationRunCommandService({
    cancelJob,
    readJobStatus: getJobStatus
  });
  return { operationRunService, operationRunCommandService };
}

module.exports = { createApiOperationRuntime };
