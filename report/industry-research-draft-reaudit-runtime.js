"use strict";

const {
  createIndustryResearchDraftReauditService
} = require("./industry-research-draft-reaudit-service.js");
const {
  createIndustryResearchDraftReauditReconciliationService
} = require("./industry-research-draft-reaudit-reconciliation-service.js");
const {
  createIndustryResearchDraftReauditScheduler
} = require("./industry-research-draft-reaudit-scheduler.js");

function createIndustryResearchDraftReauditReconciliationRuntime({
  postgresWikiStore,
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  intervalMs,
  batchSize,
  maxAttempts,
  log,
  reportError
} = {}) {
  const queue = createIndustryResearchDraftReauditService({
    appendAuditEvent,
    maxAttempts
  });
  const reconciler = createIndustryResearchDraftReauditReconciliationService({
    readCandidates: (limit) => postgresWikiStore.readIndustryResearchDraftReauditCandidates(limit),
    enqueueDraft: (payload) => queue.enqueueForDraft(payload, enqueuePersistedJob),
    appendAuditEvent,
    batchSize
  });
  const scheduler = createIndustryResearchDraftReauditScheduler({
    reconciler,
    intervalMs,
    log,
    reportError
  });
  return { queue, reconciler, scheduler };
}

module.exports = {
  createIndustryResearchDraftReauditReconciliationRuntime
};
