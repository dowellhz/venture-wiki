"use strict";

const { createCorpusFrontierService } = require("./corpus-frontier-service.js");
const { createCorpusFrontierScheduler } = require("./corpus-frontier-scheduler.js");

function createCorpusFrontierRuntime({
  postgresWikiStore,
  enqueuePersistedJob,
  readPendingJobs,
  appendAuditEvent,
  intervalMs,
  batchSize,
  maxPendingJobs,
  log,
  reportError
} = {}) {
  const frontierService = createCorpusFrontierService({
    repository: {
      readCorpusFrontierCursor: (key) => postgresWikiStore.readCorpusFrontierCursor(key),
      writeCorpusFrontierCursor: (key, value) => postgresWikiStore.writeCorpusFrontierCursor(key, value),
      readCorpusFrontierBatch: (options) => postgresWikiStore.readCorpusFrontierBatch(options)
    },
    enqueuePersistedJob,
    readPendingJobs,
    appendAuditEvent,
    batchSize,
    maxPendingJobs
  });
  const scheduler = createCorpusFrontierScheduler({
    frontierService,
    intervalMs,
    log,
    reportError
  });
  return { frontierService, scheduler };
}

module.exports = {
  createCorpusFrontierRuntime
};
