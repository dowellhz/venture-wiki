"use strict";

const { createPostgresWikiStore } = require("../postgres/postgres-wiki-store.js");
const {
  createPostgresWebPageCorpusStore
} = require("../postgres/crawler/postgres-web-page-corpus-store.js");
const {
  createPostgresContentRelationRepository
} = require("../postgres/content-relation/postgres-content-relation-repository.js");
const {
  createPostgresBatchIngestQueueStore
} = require("../jobs/batch-ingest-queue-store.js");
const { createReadOnlyQueryPort } = require("./read-only-query-port.js");
const {
  createPostgresLegacyDataAuditStore
} = require("../postgres/legacy-data/postgres-legacy-data-audit-store.js");
const {
  createPostgresContentRecommendationRepository
} = require("../postgres/recommendation/postgres-content-recommendation-repository.js");
const {
  createPostgresMaterialArchiveIntegrityUpgradeStore
} = require("../postgres/content/postgres-material-archive-integrity-upgrade-store.js");
const { stableHash } = require("../postgres/postgres-wiki-utils.js");
const {
  createPostgresReportRepairStore
} = require("../postgres/reporting/postgres-report-repair-store.js");
const {
  createPostgresOperationalCleanupStore
} = require("../postgres/maintenance/postgres-operational-cleanup-store.js");
const { createWikiJobCleanupStore } = require("../jobs/wiki-job-cleanup-store.js");
const { createRadarRetentionCleanupStore } = require("../jobs/radar-retention-cleanup-store.js");
const {
  createPostgresContentObjectReferenceStore
} = require("../postgres/content/postgres-content-object-reference-store.js");
const {
  collectFinancingSourceReferences
} = require("../../radar-company/financing-source-reference-service.js");
const {
  createPostgresExternalizationMigrationStore
} = require("../postgres/migration/postgres-externalization-migration-store.js");
const {
  createPostgresLegacyResearchGraphMigrationRepository
} = require("../postgres/content-relation/postgres-legacy-research-graph-migration-repository.js");
const {
  createPostgresContentRelationCleanupRepository
} = require("../postgres/content-relation/postgres-content-relation-cleanup-repository.js");
const {
  createPostgresPaperReconciliationStore
} = require("../postgres/industry-paper/postgres-paper-reconciliation-store.js");
const {
  createPostgresResearchGraphRuntimePort
} = require("./postgres-research-graph-runtime-port.js");
const {
  PostgresEntityIdentityStore
} = require("../postgres/identity/postgres-entity-identity-store.js");
const {
  PostgresEntityRelationshipStore
} = require("../postgres/identity/postgres-entity-relationship-store.js");
const { createPostgresAuditStore } = require("../postgres/postgres-audit-core.js");
const {
  PostgresOutboxStore
} = require("../postgres/workflow/postgres-outbox-store.js");
const {
  PostgresInboxStore
} = require("../postgres/workflow/postgres-inbox-store.js");
const {
  DATA_ACCESS_CAPABILITIES,
  createRequiredCapabilityView,
  createWikiApiDataAccess,
  createAuditQueryDataAccess,
  createFundingRepairDataAccess,
  createContentRelationCanaryDataAccess,
  createRecommendationCanaryDataAccess,
  createRepairBackfillDataAccess,
  createPersonDuplicateMaintenanceDataAccess,
  createPersonEnrichmentEnqueueDataAccess,
  createMaterialArchiveUpgradeDataAccess,
  createReportRepairDataAccess,
  createJobCleanupDataAccess,
  createMigrationLifecycleDataAccess,
  createClassificationHistoryMigrationDataAccess,
  createFinancingRadarLegacyMigrationDataAccess,
  createUsCompanyVersionRestoreDataAccess,
  createSmokeFixtureDataAccess,
  createContentWorkerDataAccess,
  createMaintenanceDataAccess,
  createCnRadarDataAccess,
  createOverseasRadarDataAccess,
  createReportingDataAccess
} = require("./runtime-data-access.js");

function createPostgresWikiApiDataAccess(options) {
  return createView(createWikiApiDataAccess, options);
}

function createPostgresAuditQueryDataAccess(options) {
  return createView(createAuditQueryDataAccess, options);
}

function createPostgresAuditRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  const readOnlyQuery = createReadOnlyQueryPort({ query: repository.query });
  return Object.freeze({
    dataAccess: Object.freeze({
      ...createAuditQueryDataAccess({ repository }),
      query: readOnlyQuery.query
    })
  });
}

function createPostgresLegacyDataAuditRuntimeStorage({ entryContentStore, ...options } = {}) {
  const repository = createPostgresWikiStore({ ...options, entryContentStore });
  const store = createPostgresLegacyDataAuditStore({
    query: repository.query,
    withClient: repository.withClient,
    readEntryById: repository.readEntryById,
    commitEntryMaintenancePatch: repository.commitEntryMaintenancePatch,
    commitEntrySourceLinkMaintenance: repository.commitEntrySourceLinkMaintenance,
    entryContentStore,
    close: () => repository.close?.()
  });
  return Object.freeze({ ...store, isEnabled: repository.isEnabled.bind(repository) });
}

function createPostgresFundingRepairRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createFundingRepairDataAccess({ repository }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    })
  });
}

function createPostgresFundingCorrectionRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    contentRelationRepository: createPostgresContentRelationRepository({ postgresWikiStore: repository }),
    dataAccess: createFundingRepairDataAccess({ repository })
  });
}

function createPostgresMaterialArchiveUpgradeRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createMaterialArchiveUpgradeDataAccess({ repository }),
    repository: createPostgresMaterialArchiveIntegrityUpgradeStore({
      withClient: repository.withClient,
      stableHash
    })
  });
}

function createPostgresReportRepairRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  const dataAccess = createReportRepairDataAccess({ repository });
  const repairRepository = createPostgresReportRepairStore({
    query: repository.query
  });
  return Object.freeze({
    store: Object.freeze({ ...dataAccess, ...repairRepository })
  });
}

function createPostgresJobCleanupRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createJobCleanupDataAccess({ repository }),
    cleanupStore: createWikiJobCleanupStore({ query: repository.query }),
    radarCleanupStore: createRadarRetentionCleanupStore({ query: repository.query }),
    operationalCleanupStore: createPostgresOperationalCleanupStore({ query: repository.query }),
    contentObjectReferenceStore: createPostgresContentObjectReferenceStore({
      query: repository.query,
      withClient: repository.withClient
    }),
    financingSourceReferenceStore: createPostgresContentObjectReferenceStore({
      query: repository.query,
      withClient: repository.withClient,
      collectReferences: collectFinancingSourceReferences,
      matchNeedle: "financing-radar-sources/",
      referenceScope: "postgres-current-schema:financing-sources"
    })
  });
}

function createPostgresJobResultExternalizationMigrationStorage(options) {
  return createExternalizationMigrationStorage("jobs", options);
}

function createPostgresSourceContentExternalizationMigrationStorage(options) {
  return createExternalizationMigrationStorage("sources", options);
}

function createExternalizationMigrationStorage(collection, options) {
  const repository = createPostgresWikiStore(options);
  return createPostgresExternalizationMigrationStore({
    collection,
    query: repository.query,
    readJobs: repository.readJobs,
    isEnabled: repository.isEnabled,
    close: repository.close
  });
}

function createPostgresClassificationHistoryMigrationDataAccess(options) {
  return createView(createClassificationHistoryMigrationDataAccess, options);
}

function createPostgresFinancingRadarLegacyMigrationDataAccess(options) {
  return createView(createFinancingRadarLegacyMigrationDataAccess, options);
}

function createPostgresUsCompanyVersionRestoreDataAccess(options) {
  return createView(createUsCompanyVersionRestoreDataAccess, options);
}

function createPostgresBootstrapDataAccess(options) {
  return createView(createSmokeFixtureDataAccess, options);
}

function createPostgresLegacyResearchGraphMigrationRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createMigrationLifecycleDataAccess({ repository }),
    migrationRepository: createPostgresLegacyResearchGraphMigrationRepository({
      postgresWikiStore: repository
    }),
    relationRepository: createPostgresContentRelationRepository({
      postgresWikiStore: repository
    })
  });
}

function createPostgresContentRelationCleanupRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createMigrationLifecycleDataAccess({ repository }),
    cleanupRepository: createPostgresContentRelationCleanupRepository({
      postgresWikiStore: repository
    })
  });
}

function createPostgresNormalizeStateMigrationStorage(options) {
  const repository = createPostgresWikiStore(options);
  const lifecycle = createMigrationLifecycleDataAccess({ repository });
  return Object.freeze({
    ...lifecycle,
    readMaintenanceStateSnapshot: async () => repository.readState()
  });
}

function createPostgresContentRelationCanaryRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    contentRelationRepository: createPostgresContentRelationRepository({ postgresWikiStore: repository }),
    dataAccess: createContentRelationCanaryDataAccess({ repository })
  });
}

function createPostgresRecommendationCanaryRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    contentRecommendationRepository: createPostgresContentRecommendationRepository({
      postgresWikiStore: repository
    }),
    dataAccess: createRecommendationCanaryDataAccess({ repository })
  });
}

function createPostgresRepairBackfillDataAccess(options) {
  return createView(createRepairBackfillDataAccess, options);
}

function createPostgresPersonDuplicateMaintenanceDataAccess(options) {
  return createView(createPersonDuplicateMaintenanceDataAccess, options);
}

function createPostgresPersonEnrichmentEnqueueDataAccess(options) {
  return createView(createPersonEnrichmentEnqueueDataAccess, options);
}

function createPostgresContentWorkerDataAccess(options) {
  return createView(createContentWorkerDataAccess, options);
}

function createPostgresContentWorkerRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createRequiredCapabilityView("content-worker", DATA_ACCESS_CAPABILITIES.contentWorker, { repository }),
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore: repository }),
    contentRelationRepository: createPostgresContentRelationRepository({ postgresWikiStore: repository }),
    paperReconciliationStore: createPostgresPaperReconciliationStore({ query: repository.query }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    })
  });
}

function createPostgresMaintenanceDataAccess(options) {
  return createView(createMaintenanceDataAccess, options);
}

function createPostgresMaintenanceRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  const auditStore = createPostgresAuditStore({
    query: repository.query,
    withClient: repository.withClient
  });
  return Object.freeze({
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore: repository }),
    contentRelationRepository: createPostgresContentRelationRepository({
      postgresWikiStore: repository
    }),
    dataAccess: createRequiredCapabilityView("knowledge-maintenance-worker", DATA_ACCESS_CAPABILITIES.maintenance, { repository }),
    identityProjectionStorage: Object.freeze({
      identityStore: new PostgresEntityIdentityStore({
        query: repository.query,
        withClient: repository.withClient,
        recordAuditEventWithClient: auditStore.recordAuditEventWithClient
      }),
      relationshipStore: new PostgresEntityRelationshipStore({
        query: repository.query,
        withClient: repository.withClient,
        recordAuditEventWithClient: auditStore.recordAuditEventWithClient
      }),
      readEntryById: repository.readEntryById,
      readUsCompanyFundingBundle: repository.readUsCompanyFundingBundle
    }),
    inboxStore: new PostgresInboxStore({ query: repository.query }),
    outboxStore: new PostgresOutboxStore({
      query: repository.query,
      withClient: repository.withClient
    }),
    recommendationRepository: createPostgresContentRecommendationRepository({
      postgresWikiStore: repository
    }),
    researchGraphPort: createPostgresResearchGraphRuntimePort({ repository }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    })
  });
}

function createPostgresCnRadarDataAccess(options) {
  return createView(createCnRadarDataAccess, options);
}

function createPostgresCnRadarRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createRequiredCapabilityView("radar-cn-worker", DATA_ACCESS_CAPABILITIES.cnRadar, { repository }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    })
  });
}

function createPostgresOverseasRadarDataAccess(options) {
  return createView(createOverseasRadarDataAccess, options);
}

function createPostgresOverseasRadarRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    contentRelationRepository: createPostgresContentRelationRepository({ postgresWikiStore: repository }),
    dataAccess: createRequiredCapabilityView("radar-overseas-worker", DATA_ACCESS_CAPABILITIES.overseasRadar, { repository }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    })
  });
}

function createPostgresReportingDataAccess(options) {
  return createView(createReportingDataAccess, options);
}

function createPostgresReportingRuntimeStorage(options) {
  const repository = createPostgresWikiStore(options);
  return Object.freeze({
    dataAccess: createRequiredCapabilityView("report-delivery-worker", DATA_ACCESS_CAPABILITIES.reporting, { repository })
  });
}

function createView(factory, options) {
  const repository = createPostgresWikiStore(options);
  return factory({ repository });
}

module.exports = {
  createPostgresAuditQueryDataAccess,
  createPostgresAuditRuntimeStorage,
  createPostgresLegacyDataAuditRuntimeStorage,
  createPostgresFundingRepairRuntimeStorage,
  createPostgresFundingCorrectionRuntimeStorage,
  createPostgresMaterialArchiveUpgradeRuntimeStorage,
  createPostgresReportRepairRuntimeStorage,
  createPostgresJobCleanupRuntimeStorage,
  createPostgresJobResultExternalizationMigrationStorage,
  createPostgresSourceContentExternalizationMigrationStorage,
  createPostgresClassificationHistoryMigrationDataAccess,
  createPostgresFinancingRadarLegacyMigrationDataAccess,
  createPostgresUsCompanyVersionRestoreDataAccess,
  createPostgresBootstrapDataAccess,
  createPostgresLegacyResearchGraphMigrationRuntimeStorage,
  createPostgresContentRelationCleanupRuntimeStorage,
  createPostgresNormalizeStateMigrationStorage,
  createPostgresContentRelationCanaryRuntimeStorage,
  createPostgresRecommendationCanaryRuntimeStorage,
  createPostgresRepairBackfillDataAccess,
  createPostgresPersonDuplicateMaintenanceDataAccess,
  createPostgresPersonEnrichmentEnqueueDataAccess,
  createPostgresWikiApiDataAccess,
  createPostgresContentWorkerDataAccess,
  createPostgresContentWorkerRuntimeStorage,
  createPostgresMaintenanceDataAccess,
  createPostgresMaintenanceRuntimeStorage,
  createPostgresCnRadarDataAccess,
  createPostgresCnRadarRuntimeStorage,
  createPostgresOverseasRadarDataAccess,
  createPostgresOverseasRadarRuntimeStorage,
  createPostgresReportingDataAccess,
  createPostgresReportingRuntimeStorage
};
