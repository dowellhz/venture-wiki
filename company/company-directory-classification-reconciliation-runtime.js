"use strict";

const {
  createCompanyDirectoryClassificationJobService
} = require("./company-directory-classification-job.js");
const {
  createCompanyDirectoryClassificationReconciliationService
} = require("./company-directory-classification-reconciliation-service.js");
const {
  createCompanyDirectoryClassificationReconciliationScheduler
} = require("./company-directory-classification-reconciliation-scheduler.js");
const {
  persistCompanyDirectoryAiClassification
} = require("./company-directory-ai-classification-batch-service.js");

function createCompanyDirectoryClassificationReconciliationRuntime({
  postgresWikiStore,
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  intervalMs,
  batchSize,
  log,
  reportError
} = {}) {
  const queue = createCompanyDirectoryClassificationJobService({
    enqueuePersistedJob,
    enqueueClassificationJob: postgresWikiStore.enqueueClassificationJob,
    readTaxonomy: () => postgresWikiStore.readCompanyDirectoryTaxonomy(),
    persistClassification: (payload) => persistCompanyDirectoryAiClassification({
      store: postgresWikiStore,
      ...payload
    }),
    appendAuditEvent
  });
  const reconciler = createCompanyDirectoryClassificationReconciliationService({
    readCompanies: () => postgresWikiStore.readEntriesByType("公司"),
    readTaxonomy: () => postgresWikiStore.readCompanyDirectoryTaxonomy(),
    enqueueClassification: queue.enqueueForEntry,
    appendAuditEvent,
    batchSize
  });
  const scheduler = createCompanyDirectoryClassificationReconciliationScheduler({
    reconciler,
    intervalMs,
    log,
    reportError
  });

  return {
    queue,
    reconciler,
    scheduler
  };
}

module.exports = {
  createCompanyDirectoryClassificationReconciliationRuntime
};
