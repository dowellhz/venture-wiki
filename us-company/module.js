"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { Result } = require("../shared/result.js");
const { createUsCompanyRadarAdminService } = require("./admin-service.js");
const { createUsCompanyRoutes } = require("./routes.js");
const { createUsCompanyAdminRuntimeServices } = require("./radar-runtime-services.js");

const US_COMPANY_MODULE_CAPABILITIES = Object.freeze({
  ADMIN: "us-company.radar.admin",
  AUDIT: "platform.audit",
  CLASSIFIER: "company.directory-classifier",
  CONTENT_RELATION: "content-relation.service",
  CRAWLER: "platform.crawler",
  DIRECTORY_READER: "us-company.directory-reader",
  DISCOVERY: "us-company.radar.discovery",
  ENRICHMENT: "us-company.radar.enrichment",
  FUNDING_PARTICIPANT_REVIEW: "us-company.funding-participant-review",
  IDENTITY: "entity-identity.service",
  INGEST_JOB_READER: "platform.jobs.read",
  JOB_ENQUEUE: "platform.jobs.enqueue",
  PROFILE_REFRESH_SEARCH: "us-company.profile-refresh.search",
  RADAR_SEARCH: "us-company.radar.search",
  PROFILE: "us-company.profile",
  PROFILE_OPTIONS: "company.profile-v2-options",
  REPOSITORY: "us-company.repository",
  STATE: "us-company.radar.state"
});

function createUsCompanyModule({
  createAdminService = createUsCompanyRadarAdminService,
  pipelineConfig = {}
} = {}) {
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "us-company",
    version: "1",
    requires: [
      capability.STATE,
      capability.DISCOVERY,
      capability.ENRICHMENT
    ],
    optional: [
      capability.AUDIT,
      capability.CLASSIFIER,
      capability.CONTENT_RELATION,
      capability.CRAWLER,
      capability.DIRECTORY_READER,
      capability.INGEST_JOB_READER,
      capability.JOB_ENQUEUE,
      capability.FUNDING_PARTICIPANT_REVIEW,
      capability.IDENTITY,
      capability.PROFILE,
      capability.PROFILE_REFRESH_SEARCH,
      capability.RADAR_SEARCH,
      capability.PROFILE_OPTIONS,
      capability.REPOSITORY
    ],
    provides: [capability.ADMIN],
    contracts: [
      { kind: "query", name: "us-company.radar.status", version: 1, role: "handles" },
      { kind: "query", name: "us-company.radar.runs", version: 1, role: "handles" },
      { kind: "health", name: "us-company.radar", version: 1, role: "reports" }
    ],
    create: (context) => {
      const state = context[capability.STATE];
      const audit = context[capability.AUDIT];
      const appendAuditEvent = audit?.record || audit || (async () => {});
      const adminRuntime = createUsCompanyAdminRuntimeServices({
        searchPort: context[capability.RADAR_SEARCH] || null,
        crawlerService: context[capability.CRAWLER] || null,
        profileRefreshSearchPort: context[capability.PROFILE_REFRESH_SEARCH] || null,
        repository: context[capability.REPOSITORY] || null,
        appendAuditEvent,
        discoveryService: context[capability.DISCOVERY],
        enrichmentService: context[capability.ENRICHMENT],
        profileService: context[capability.PROFILE]
      });
      const adminService = createAdminService({
        pipelineConfig,
        readState: state?.read,
        writeState: state?.write,
        postgresWikiStore: context[capability.REPOSITORY] || null,
        readIngestJob: context[capability.INGEST_JOB_READER] || null,
        enqueuePersistedJob: context[capability.JOB_ENQUEUE] || null,
        appendAuditEvent,
        searchPort: context[capability.RADAR_SEARCH] || null,
        discoveryService: adminRuntime.discoveryService,
        enrichmentService: adminRuntime.enrichmentService,
        profileSourceCompletionService: adminRuntime.profileSourceCompletionService,
        manualEvidenceUrlService: adminRuntime.manualEvidenceUrlService,
        fundingParticipantReviewService: context[capability.FUNDING_PARTICIPANT_REVIEW] || null,
        usCompanyDirectoryStateReader: context[capability.DIRECTORY_READER] || null,
        profileService: adminRuntime.profileService,
        classifyCompanyDirectory: context[capability.CLASSIFIER] || null,
        contentRelationService: context[capability.CONTENT_RELATION] || null,
        entityIdentityService: context[capability.IDENTITY] || null,
        companyProfileV2Options: context[capability.PROFILE_OPTIONS] || {}
      });
      return {
        capabilities: { [capability.ADMIN]: adminService },
        contractHandlers: [
          {
            kind: "query",
            name: "us-company.radar.status",
            version: 1,
            handler: () => adminService.getStatus()
          },
          {
            kind: "query",
            name: "us-company.radar.runs",
            version: 1,
            handler: (message = {}) => typeof context[capability.REPOSITORY]?.readRecentUsCompanyRadarRuns === "function"
              ? context[capability.REPOSITORY].readRecentUsCompanyRadarRuns(message.limit)
              : Result.fail("海外雷达运行记录不可用", { unavailable: true })
          }
        ],
        contributions: {
          "api-route-factories": createUsCompanyApiRouteFactory(adminService, adminRuntime.profileService, pipelineConfig),
          health: {
            name: "us-company-radar",
            read: () => adminService.getStatus()
          }
        }
      };
    }
  });
}

function createUsCompanyApiRouteFactory(adminService, profileService, pipelineConfig) {
  return {
    id: "us-company.protected",
    phase: "protected",
    order: 120,
    replaces: "us-company.protected",
    create: (context = {}) => {
      const routes = createUsCompanyRoutes({
        ...context,
        usCompanyProfileService: context.usCompanyProfileService || profileService, pipelineConfig,
        crawlerService: context.usCompanyRadarCrawlerService || context.crawlerService,
        onBeforeHandle: context.onBeforeUsCompanyRadarHandle,
        onConfigSaved: context.onUsCompanyRadarConfigSaved,
        usCompanyRadarAdminService: adminService
      });
      return {
        id: "us-company.protected",
        phase: "protected",
        order: 120,
        replaces: "us-company.protected",
        handle: routes.handle
      };
    }
  };
}

module.exports = {
  US_COMPANY_MODULE_CAPABILITIES,
  createUsCompanyApiRouteFactory,
  createUsCompanyModule
};
