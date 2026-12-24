"use strict";

const {
  createIndustryResearchDraftReauditService
} = require("./industry-research-draft-reaudit-service.js");
const {
  createIndustryResearchDraftRepairService
} = require("./industry-research-draft-repair-service.js");

function createIndustryResearchDraftReauditWorkerService(deps = {}, services = {}) {
  const repairService = createIndustryResearchDraftRepairService({
    openDeepResearchClient: services.openDeepResearchClient,
    researchSourceService: services.industryResearchSourceService,
    appendAuditEvent: deps.appendAuditEvent
  });
  return createIndustryResearchDraftReauditService({
    store: deps.postgresWikiStore,
    researchSourceService: services.industryResearchSourceService,
    repairService,
    publishPort: services.publishPort,
    appendAuditEvent: deps.appendAuditEvent,
    maxAttempts: deps.readPositiveIntEnv("INGEST_WORKER_INDUSTRY_DRAFT_REAUDIT_MAX_ATTEMPTS", 2),
    now: deps.now
  });
}

module.exports = {
  createIndustryResearchDraftReauditWorkerService
};
