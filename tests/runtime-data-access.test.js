"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  DATA_ACCESS_CAPABILITIES,
  createRequiredCapabilityView,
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
  createServerRuntimeDataAccess,
  createWikiApiDataAccess,
  createContentWorkerDataAccess,
  createMaintenanceDataAccess,
  createCnRadarDataAccess,
  createOverseasRadarDataAccess,
  createReportingDataAccess
} = require("../storage/data-access/runtime-data-access.js");
const {
  MAINTENANCE_JOB_EXECUTION_CAPABILITIES
} = require("../storage/data-access/ingest-worker-runtime-capabilities.js");

const FACTORIES = [
  ["wikiApi", createWikiApiDataAccess],
  ["contentWorker", createContentWorkerDataAccess],
  ["maintenance", createMaintenanceDataAccess],
  ["cnRadar", createCnRadarDataAccess],
  ["overseasRadar", createOverseasRadarDataAccess],
  ["reporting", createReportingDataAccess]
];

test("six runtime Data Access factories expose only declared capabilities", async () => {
  for (const [name, factory] of FACTORIES) {
    const calls = [];
    const source = createPort([...DATA_ACCESS_CAPABILITIES[name], "undeclaredWrite"], calls);
    const dataAccess = factory({ repository: source });

    assert.deepEqual(Object.keys(dataAccess), DATA_ACCESS_CAPABILITIES[name]);
    assert.equal(dataAccess.undeclaredWrite, undefined);
    assert.equal(dataAccess.repository, undefined);
    assert.equal(Object.isFrozen(dataAccess), true);
    const firstCapability = DATA_ACCESS_CAPABILITIES[name][0];
    await dataAccess[firstCapability](name);
    assert.deepEqual(calls, [[firstCapability, name]]);
  }
});

test("worker Data Access exposes scheduler ports without raw SQL escape hatches", () => {
  const source = createPort([
    ...DATA_ACCESS_CAPABILITIES.contentWorker,
    ...DATA_ACCESS_CAPABILITIES.maintenance,
    "query",
    "withClient"
  ], []);
  const content = createContentWorkerDataAccess({ repository: source });
  const maintenance = createMaintenanceDataAccess({ repository: source });

  assert.equal(typeof content.readIndustryResearchDraftReauditCandidates, "function");
  assert.equal(typeof content.readCorpusFrontierCursor, "function");
  assert.equal(typeof content.writeCorpusFrontierCursor, "function");
  assert.equal(typeof content.readCorpusFrontierBatch, "function");
  assert.equal(typeof maintenance.readEntryRelationProjectionInput, "function");
  assert.equal(typeof maintenance.readCompanySimilarityEntries, "function");
  assert.equal(typeof maintenance.readDraftArchivalCandidates, "function");
  assert.equal(typeof maintenance.archiveDraftRecord, "function");
  assert.equal(typeof maintenance.readCorpusFrontierCursor, "function");
  assert.equal(typeof maintenance.writeCorpusFrontierCursor, "function");
  assert.equal(typeof maintenance.readCorpusFrontierBatch, "function");
  for (const dataAccess of [content, maintenance]) {
    assert.equal(dataAccess.query, undefined);
    assert.equal(dataAccess.withClient, undefined);
  }
});

test("maintenance Data Access exposes every capability required by its owned job runners", () => {
  const declared = new Set(DATA_ACCESS_CAPABILITIES.maintenance);
  for (const capability of MAINTENANCE_JOB_EXECUTION_CAPABILITIES) {
    assert.equal(declared.has(capability), true, `${capability} must be declared`);
  }
  for (const capability of [
    "readSourceById",
    "writeSourceVectorIndexState",
    "updateEntrySearchDocument",
    "commitPersonEnrichmentMutation",
    "updateCompanyAutoRemediationState",
    "updateCompanyProfileLineage"
  ]) {
    assert.equal(declared.has(capability), true, `${capability} must be available to maintenance jobs`);
  }
});

test("Data Access composes disjoint Repository ports without retaining them", async () => {
  const calls = [];
  const lifecycle = createPort(["isEnabled", "ensureSchema"], calls);
  const entries = createPort(["readEntryById"], calls);
  const dataAccess = createWikiApiDataAccess({ lifecycle, entries });

  assert.deepEqual(Object.keys(dataAccess), ["isEnabled", "ensureSchema", "readEntryById"]);
  assert.equal(dataAccess.lifecycle, undefined);
  assert.equal(dataAccess.entries, undefined);
  await dataAccess.readEntryById("entry-1");
  assert.deepEqual(calls.at(-1), ["readEntryById", "entry-1"]);
});

test("Data Access rejects ambiguous Repository ownership", () => {
  assert.throws(
    () => createContentWorkerDataAccess({ first: { findJob() {} }, second: { findJob() {} } }),
    /multiple Repository owners/
  );
});

test("required Data Access contract rejects missing capabilities with stable details", () => {
  assert.throws(
    () => createRequiredCapabilityView("content-worker", ["findJob", "upsertJob"], {
      jobs: { findJob() {} }
    }),
    (error) => {
      assert.equal(error.code, "DATA_ACCESS_CAPABILITY_MISSING");
      assert.equal(error.dataAccess, "content-worker");
      assert.deepEqual(error.missing, ["upsertJob"]);
      return true;
    }
  );
});

test("audit query Data Access excludes mutation and raw SQL capabilities", () => {
  const dataAccess = createAuditQueryDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.auditQuery,
    "query",
    "writeDraftRecord",
    "commitApprovedDraftState",
    "recordAuditEvent"
  ], []) });

  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.writeDraftRecord, undefined);
  assert.equal(dataAccess.commitApprovedDraftState, undefined);
  assert.equal(dataAccess.recordAuditEvent, undefined);
  assert.equal(typeof dataAccess.readEntriesByType, "function");
  assert.equal(Object.isFrozen(dataAccess), true);
});

test("repair and canary Data Access expose only their purpose-specific commands", () => {
  const source = createPort([
    ...DATA_ACCESS_CAPABILITIES.fundingRepair,
    ...DATA_ACCESS_CAPABILITIES.contentRelationCanary,
    ...DATA_ACCESS_CAPABILITIES.recommendationCanary,
    "query",
    "withClient",
    "writeDraftRecord"
  ], []);
  const repair = createFundingRepairDataAccess({ repository: source });
  const relation = createContentRelationCanaryDataAccess({ repository: source });
  const recommendation = createRecommendationCanaryDataAccess({ repository: source });

  assert.equal(typeof repair.commitCompanyFundingParticipantRepair, "function");
  assert.equal(typeof repair.commitUsCompanyFundingCorrection, "function");
  assert.equal(repair.query, undefined);
  assert.equal(typeof relation.readEntryRelationProjectionInput, "function");
  assert.equal(relation.commitCompanyFundingParticipantRepair, undefined);
  assert.equal(typeof recommendation.readUsCompanySimilarityCorpusVersion, "function");
  assert.equal(recommendation.query, undefined);
  assert.equal(recommendation.withClient, undefined);
  assert.equal(recommendation.writeDraftRecord, undefined);
});

test("repair/backfill Data Access excludes raw SQL and whole-state mutation", () => {
  const dataAccess = createRepairBackfillDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.repairBackfill,
    "query",
    "withClient",
    "readState",
    "writeState",
    "syncState"
  ], []) });

  assert.equal(typeof dataAccess.commitCompanyProfileV2Backfill, "function");
  assert.equal(typeof dataAccess.commitPersonMaintenanceBatch, "function");
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.readState, undefined);
  assert.equal(dataAccess.writeState, undefined);
  assert.equal(dataAccess.syncState, undefined);
});

test("person maintenance Data Access separates review and enqueue capabilities", () => {
  const source = createPort([
    ...DATA_ACCESS_CAPABILITIES.personDuplicateMaintenance,
    ...DATA_ACCESS_CAPABILITIES.personEnrichmentEnqueue,
    "query", "withClient", "readState", "commitApprovedDraftState"
  ], []);
  const duplicates = createPersonDuplicateMaintenanceDataAccess({ repository: source });
  const enqueue = createPersonEnrichmentEnqueueDataAccess({ repository: source });

  assert.equal(typeof duplicates.commitPersonIdentityMerge, "function");
  assert.equal(typeof duplicates.claimPipelineCheckpoint, "function");
  assert.equal(duplicates.upsertJob, undefined);
  assert.equal(typeof enqueue.upsertJob, "function");
  assert.equal(typeof enqueue.readEntriesByType, "function");
  assert.equal(enqueue.commitPersonIdentityMerge, undefined);
  for (const dataAccess of [duplicates, enqueue]) {
    assert.equal(dataAccess.query, undefined);
    assert.equal(dataAccess.withClient, undefined);
    assert.equal(dataAccess.readState, undefined);
    assert.equal(dataAccess.commitApprovedDraftState, undefined);
  }
});

test("material archive upgrade Data Access exposes lifecycle only", () => {
  const dataAccess = createMaterialArchiveUpgradeDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.materialArchiveUpgrade,
    "query", "withClient", "readState", "writeState"
  ], []) });

  assert.deepEqual(Object.keys(dataAccess), DATA_ACCESS_CAPABILITIES.materialArchiveUpgrade);
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.readState, undefined);
  assert.equal(dataAccess.writeState, undefined);
});

test("report repair Data Access excludes raw SQL and unrelated writes", () => {
  const dataAccess = createReportRepairDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.reportRepair,
    "query", "withClient", "writeEntryRecord", "commitApprovedDraftState"
  ], []) });

  assert.equal(typeof dataAccess.readEntryById, "function");
  assert.equal(typeof dataAccess.commitMarkdownReportLayoutRepair, "function");
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.writeEntryRecord, undefined);
  assert.equal(dataAccess.commitApprovedDraftState, undefined);
});

test("job cleanup Data Access exposes bounded retention commands without raw SQL", () => {
  const dataAccess = createJobCleanupDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.jobCleanup,
    "query", "withClient", "readState", "writeState", "upsertJob"
  ], []) });

  assert.equal(typeof dataAccess.cleanupJobs, "function");
  assert.equal(typeof dataAccess.cleanupPipelineCheckpoints, "function");
  assert.equal(typeof dataAccess.cleanupTaskArtifacts, "function");
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.readState, undefined);
  assert.equal(dataAccess.writeState, undefined);
  assert.equal(dataAccess.upsertJob, undefined);
});

test("migration Data Access scopes each destructive workflow", () => {
  const source = createPort([
    ...DATA_ACCESS_CAPABILITIES.classificationHistoryMigration,
    ...DATA_ACCESS_CAPABILITIES.financingRadarLegacyMigration,
    ...DATA_ACCESS_CAPABILITIES.usCompanyVersionRestore,
    "query", "withClient", "readState", "writeState"
  ], []);
  const lifecycle = createMigrationLifecycleDataAccess({ repository: source });
  const classification = createClassificationHistoryMigrationDataAccess({ repository: source });
  const radar = createFinancingRadarLegacyMigrationDataAccess({ repository: source });
  const restore = createUsCompanyVersionRestoreDataAccess({ repository: source });

  assert.equal(typeof classification.migrateClassificationHistory, "function");
  assert.equal(classification.migrateFinancingRadarLegacyState, undefined);
  assert.equal(typeof radar.migrateFinancingRadarLegacyState, "function");
  assert.equal(radar.upsertUsCompanyRecord, undefined);
  assert.equal(typeof restore.upsertUsCompanyRecord, "function");
  assert.equal(restore.migrateClassificationHistory, undefined);
  assert.deepEqual(Object.keys(lifecycle), DATA_ACCESS_CAPABILITIES.migrationLifecycle);
  for (const dataAccess of [lifecycle, classification, radar, restore]) {
    assert.equal(dataAccess.query, undefined);
    assert.equal(dataAccess.withClient, undefined);
    assert.equal(dataAccess.readState, undefined);
    assert.equal(dataAccess.writeState, undefined);
  }
});

test("smoke fixture Data Access exposes only local fixture mutations", () => {
  const dataAccess = createSmokeFixtureDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.smokeFixture,
    "query", "withClient", "readState", "writeState", "commitApprovedDraftState"
  ], []) });

  assert.equal(typeof dataAccess.writeAuthState, "function");
  for (const method of ["enqueueRadarScanJob", "claimRadarScanJob", "writeFinancingRadarScan", "finalizeJob"]) {
    assert.equal(typeof dataAccess[method], "function", method);
  }
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.readState, undefined);
  assert.equal(dataAccess.writeState, undefined);
  assert.equal(dataAccess.commitApprovedDraftState, undefined);
});

test("server runtime Data Access excludes raw SQL and whole-state mutation", () => {
  const dataAccess = createServerRuntimeDataAccess({ repository: createPort([
    ...DATA_ACCESS_CAPABILITIES.serverRuntime,
    "query", "withClient", "readState", "writeState", "syncState"
  ], []) });

  assert.equal(typeof dataAccess.readEntryById, "function");
  for (const method of ["commitManualEntryCreation", "commitVersionedEntryMutation", "listEntryVersions", "getEntryVersion"]) {
    assert.equal(typeof dataAccess[method], "function", method);
  }
  assert.equal(typeof dataAccess.commitApprovedDraftState, "function");
  assert.equal(dataAccess.query, undefined);
  assert.equal(dataAccess.withClient, undefined);
  assert.equal(dataAccess.readState, undefined);
  assert.equal(dataAccess.writeState, undefined);
  assert.equal(dataAccess.syncState, undefined);
  assert.equal(Object.isFrozen(dataAccess), true);
});

test("runtime Data Access capability declarations contain no duplicates", () => {
  for (const [name, capabilities] of Object.entries(DATA_ACCESS_CAPABILITIES)) {
    assert.equal(new Set(capabilities).size, capabilities.length, `${name} capabilities are unique`);
  }
});

function createPort(capabilities, calls) {
  return Object.fromEntries(capabilities.map((capability) => [
    capability,
    async (...args) => {
      calls.push([capability, ...args]);
      return capability;
    }
  ]));
}

test("API services use native paging and aggregates through the runtime boundary", async () => {
  const { createUsCompanyDirectoryService } = require("../us-company/directory-service.js");
  const { createTokenUsageProjectionService } = require("../operations/token-usage-projection-service.js");
  const repository = createServerRuntimeDataAccess({ repository: {
    isEnabled: () => true,
    readUsCompanyRecords: () => assert.fail("unbounded company read"),
    readUsCompanyDirectoryRecords: () => assert.fail("unpaged directory"),
    readUsCompanyDirectoryPage: async ({ page }) => ({
      records: [{ id: "one", title: "Example" }], total: 22, pagination: { page }
    }),
    readTokenUsagePeriodAggregates: async () => [],
    readTokenUsageGrandTotals: async () => [],
    readTokenUsagePeriodCoverage: async () => ({ complete: true })
  } });
  const directory = createUsCompanyDirectoryService({ usCompanyStore: repository });
  const result = await directory.listDirectory({ page: 2, pageSize: 10 });
  assert.equal(result.total, 22);
  assert.equal(result.items.length, 1);
  assert.equal(result.pagination.page, 2);
  const usage = createTokenUsageProjectionService({
    repository, readAuditEvents: () => assert.fail("unbounded audit read")
  });
  await usage.getSummary({ days: 7 });
});

test("US company detail resolves the reference code through the server runtime without reading full records", async () => {
  const { createUsCompanyDetailService } = require("../us-company/detail-service.js");
  const reads = [];
  const repository = createServerRuntimeDataAccess({ repository: {
    readUsCompanyById: async (id) => ({ id, title: "Example" }),
    readUsCompanyReferenceCode: async (id) => {
      reads.push(id);
      return "US1234";
    },
    readUsCompanyRecords: () => assert.fail("detail must not load the company corpus")
  } });
  const service = createUsCompanyDetailService({ usCompanyStore: repository });
  const detail = await service.readDetail("us_example");
  assert.deepEqual(reads, ["us_example"]);
  assert.equal(detail.entry.usCompanyReferenceCode, "US1234");
  assert.equal(detail.company.referenceCode, "US1234");
});

test("API runtime exposes paginated company and entry version readers", async () => {
  const calls = [];
  const readers = ["listUsCompanyVersions", "listEntryVersions", "getEntryVersion"];
  const repository = createServerRuntimeDataAccess({ repository: createPort(readers, calls) });
  await repository.listUsCompanyVersions("us_1", { offset: 10, limit: 10 });
  await repository.listEntryVersions("e1", { offset: 10, limit: 10 });
  await repository.getEntryVersion("v1");
  assert.deepEqual(calls, [
    ["listUsCompanyVersions", "us_1", { offset: 10, limit: 10 }],
    ["listEntryVersions", "e1", { offset: 10, limit: 10 }],
    ["getEntryVersion", "v1"]
  ]);
});
