"use strict";
const { MAINTENANCE_JOB_EXECUTION_CAPABILITIES } = require("./ingest-worker-runtime-capabilities.js");
const { createCapabilityView, createRequiredCapabilityView } = require("./repository-capability-view.js");
const LIFECYCLE = ["isEnabled", "ensureSchema", "checkReadiness", "readPoolMetrics", "close"];
const AUDIT = ["recordAuditEvent", "readAuditEvents"];
const JOBS = [
  "readJobs", "readJobSummaries", "readRunnableJobs", "readIngestJobSummaries",
  "cancelJobsByIds", "cleanupJobs", "writeJobs", "findJob", "upsertJob",
  "finalizeJob", "claimJob", "requeueJob"
];
const CHECKPOINTS = [
  "readPipelineCheckpoint", "readLatestPipelineCheckpoint", "writePipelineCheckpoint",
  "claimPipelineCheckpoint", "renewPipelineCheckpoint", "releasePipelineCheckpoint"
];
const ENTRY_PRESENTATIONS = ["readEntryPresentation", "readLatestEntryPresentation", "upsertEntryPresentation",
  "markEntryPresentationsStale", "readEntryPresentationCandidates"];
const AUDIT_QUERY = [
  "isEnabled", "ensureSchema", "checkReadiness", "readPoolMetrics", "close",
  "readEntriesByType", "readEntryById", "readSourcesByIds",
  "readUsCompanyRecords", "readUsCompanyById", "readUsCompanySources",
  "readRadarModelBudgetObservations", "readTaskArtifactObservations",
  "readPersonDuplicateReviewState", "readState", "readAuditEvents"
];
const FUNDING_REPAIR = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent",
  "readEntryById", "readEntriesByType", "readSourcesByIds",
  "commitCompanyFundingParticipantRepair",
  "readUsCompanyRecords", "readUsCompanyById", "readUsCompanySources",
  "commitUsCompanyFundingCorrection", "commitUsCompanyPublish"
];
const CONTENT_RELATION_CANARY = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent",
  "readEntryById", "readEntriesByNames", "readEntriesByType",
  "readEntryRelationProjectionInput", "readUsCompanyById", "readUsCompanyFundingBundle",
  "readPaperById", "readCompanySimilarityEntries"
];
const RECOMMENDATION_CANARY = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent",
  "readEntryById", "readCompanySimilarityCorpusVersion", "readCompanySimilarityEntries",
  "readUsCompanyById", "readUsCompanyRecords", "readUsCompanySources",
  "readUsCompanySourcesByCompanyIds", "readUsCompanySimilarityCorpusVersion"
];
const REPAIR_BACKFILL = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent", "readAuditEvents",
  "importAuditEvents",
  "readEntryById", "readEntriesByType", "readSourceById", "readSourcesByIds",
  "commitCompanyProfileV2Backfill", "commitUsCompanyProfileV2Backfill",
  "readUsCompanyRecords", "readUsCompanyById", "readUsCompanySources",
  "updateCompanyRegion", "upsertUsCompanyRecord", "replaceUsCompanyFundingBundle",
  "readUsCompanyVersions", "recordUsCompanyVersion", "replaceUsCompanySupport",
  "applyCompanyDirectoryClassification",
  "findEntityIdentityByResource", "registerEntityIdentity", "listEntityRelationships",
  "upsertEntityRelationship", "revokeEntityRelationship", "readUsCompanyFundingBundle",
  "readCompanyDirectoryTaxonomy", "commitCompanyDirectoryTaxonomy",
  "readPersonMaintenanceState", "commitPersonMaintenanceBatch",
  "reconcileUsCompanyInvestorRegistry", "commitMarkdownReportLayoutRepair",
  "commitCompanyFundingParticipantRepair", "commitUsCompanyFundingCorrection"
];
const PERSON_DUPLICATE_MAINTENANCE = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent",
  "readEntryById", "readEntriesByType", "readPersonDuplicateReviewState",
  "commitPersonIdentityMerge",
  "readPipelineCheckpoint", "writePipelineCheckpoint", "claimPipelineCheckpoint",
  "renewPipelineCheckpoint", "releasePipelineCheckpoint"
];
const PERSON_ENRICHMENT_ENQUEUE = [
  "isEnabled", "ensureSchema", "close", "recordAuditEvent",
  "readEntriesByType", "findJob", "upsertJob"
];
const MATERIAL_ARCHIVE_UPGRADE = ["isEnabled", "ensureSchema", "close"];
const REPORT_REPAIR = [
  "isEnabled", "ensureSchema", "close", "readEntryById",
  "commitMarkdownReportLayoutRepair", "commitIndustryReportReferenceRepair"
];
const JOB_CLEANUP = [
  "isEnabled", "ensureSchema", "close", "cleanupJobs", "cleanupPipelineCheckpoints",
  "readTaskArtifactRetentionPreview", "cleanupTaskArtifacts",
  "readRadarModelBudgetRetentionPreview", "runRadarModelBudgetRetention",
  "readRadarExecutionReceiptRetentionPreview", "cleanupRadarExecutionReceipts",
  "readManualEvidenceSourceRetryRetentionPreview", "runManualEvidenceSourceRetryRetention"
];
const MIGRATION_LIFECYCLE = ["isEnabled", "ensureSchema", "close"];
const CLASSIFICATION_HISTORY_MIGRATION = [
  ...MIGRATION_LIFECYCLE, "inspectClassificationHistory", "migrateClassificationHistory"
];
const FINANCING_RADAR_LEGACY_MIGRATION = [
  ...MIGRATION_LIFECYCLE, "inspectFinancingRadarLegacyState", "migrateFinancingRadarLegacyState"
];
const US_COMPANY_VERSION_RESTORE = [
  ...MIGRATION_LIFECYCLE, "readUsCompanyById", "getUsCompanyVersion",
  "recordUsCompanyVersion", "upsertUsCompanyRecord"
];
const SMOKE_FIXTURE = [
  "isEnabled", "ensureSchema", "close", "readAuthState", "writeAuthState",
  "enqueueRadarScanJob", "claimRadarScanJob", "writeFinancingRadarScan", "finalizeJob"
];
const SERVER_RUNTIME = Array.from(new Set([
  ...LIFECYCLE, ...AUDIT, ...JOBS, ...CHECKPOINTS,
  // These bounded readers prevent interactive requests from falling back to full records or audit logs.
  "readUsCompanyDirectoryPage", "readUsCompanyDirectoryRecords", "searchUsCompanyRecords",
  "readUsCompanyReferenceCode", "listUsCompanyVersions", "listEntryVersions", "getEntryVersion",
  "readTokenUsageGrandTotals", "readTokenUsagePeriodAggregates", "readTokenUsagePeriodCoverage",
  ...AUDIT_QUERY.filter((method) => method !== "readState"),
  ...FUNDING_REPAIR, ...CONTENT_RELATION_CANARY, ...RECOMMENDATION_CANARY,
  ...REPAIR_BACKFILL, ...PERSON_DUPLICATE_MAINTENANCE, ...PERSON_ENRICHMENT_ENQUEUE,
  ...REPORT_REPAIR, ...JOB_CLEANUP, ...US_COMPANY_VERSION_RESTORE,
  "readClientState", "readClientStateCore", "readWikiDirectorySummary",
  "readWikiDirectoryCompanyRootPage", "readWikiDirectoryCompanyPage", "readWikiDirectoryPage",
  "searchExactWikiTitles", "searchEntriesByText", "readEntriesByNames", "readCompanyEntryRefs", "readPersonStatusEntries",
  "readDraftById", "readDraftApprovalState", "readDraftApprovalContext",
  "readLatestCompanyDraftByTitle", "readDraftArchivalCandidates", "archiveDraftRecord",
  "writeDraftRecord", "rejectDraftRecord", "commitBlockedDraftQualityDecision",
  "commitApprovedDraftState", "commitRegenerationDraftState", "commitIngestResultState",
  "commitManualEntryCreation", "commitVersionedEntryMutation", "listEntryVersions", "getEntryVersion",
  "deleteEntryRecord", "writeSourceRecord",
  "writeSourceVectorIndexState", "countEntriesBySourceId", "readSourceIdsLinkedToEntriesOrDrafts",
  "readEntrySourceState", "readIngestContext", "recordEntryVersionAndUpdatePointer",
  "readAuthState", "writeAuthState", "readLatestEntryQualityDecision",
  "registerEntityIdentity", "findEntityAliasCandidates", "findEntityIdentifierCandidates",
  "recordEntityResolutionDecision", "readEntityIdentityMetrics", "splitEntityIdentityRedirect",
  "commitPersonEnrichmentMutation", "updateCompanyPeopleLinks", "updateEntrySearchDocument",
  "updateCompanyAutoRemediationState", "updateCompanyProfileLineage",
  "readLintScanState", "readLintState", "readLintConfig", "writeLintState", "writeLintConfig",
  "readLintStatus", "commitLintApplyTarget",
  "readFactAuditTargets", "enqueueFactAuditJob", "enqueueRemediationJob",
  "readFactAuditStatusSnapshot", "readFactAuditRouting", "readFactAuditSnapshot",
  "readFactAuditResult", "readRemediationStatusSnapshot", "isRemediationReconciliationEnabled",
  "readRemediationTargets", "readRemediationFinding", "readRemediationSnapshot",
  "readRemediationResult", "persistRemediationResult", "persistFactAuditReview",
  "commitFactAuditFindingReview", "commitLintFindingResearch", "commitEntryMaintenancePatch",
  "enqueueClassificationJob", "enqueueClassificationRetry", "readCompanyDirectoryTaxonomy",
  "readCompanyCeoRecoveryState", "readCompanyCeoRecoveryPersons", "commitCompanyCeoRecovery",
  "readRadarModelBudget", "writeRadarModelBudget", "readRadarModelBudgetCandidate",
  "bindRadarModelBudgetIdentity", "claimFinancingRadarCandidateWork",
  "checkFinancingRadarCandidateWork", "checkpointFinancingRadarCandidateWork",
  "releaseFinancingRadarCandidateWork", "readRadarRelationBudgetBinding",
  "readRadarRemediationBudgetBinding", "readRadarCeoRecoveryBudgetBinding",
  "readRadarPersonEnrichmentBudgetBinding", "readRadarFactAuditBudgetBinding",
  "readRadarClassificationBudgetBinding", "recordSourceProcessingAttempts",
  "listSourceProcessingAttempts", "openIndexModelBudget", "writeIndexModelBudget",
  "readFinancingRadarState", "writeFinancingRadarScan", "commitFinancingRadarMutation",
  "patchFinancingRadarCandidate", "readFinancingRadarStatusState",
  "readRadarDraftApprovalBinding", "readRadarModelArtifact", "findRadarModelArtifact",
  "writeRadarModelArtifact", "bindRadarCandidateModelBudgetIdentity",
  "claimFinancingRadarNotification", "completeFinancingRadarNotification",
  "readFinancingRadarNotificationStatus", "reconcileFinancingRadarNotification",
  "readFinancingRadarDrafts", "readRecentUsCompanyRadarRuns", "readUsCompanyRadarCandidate",
  "readUsCompanyRadarState", "readUsCompanyRadarStatusState", "writeUsCompanyRadarState",
  "commitUsCompanyRadarCandidate", "claimDiscoveryEvents", "commitDiscoveryEventModelExecution",
  "readDiscoveryEventByKey", "readDiscoveryEntityIdentityMatches", "readDiscoveryEventMetrics",
  "readDiscoveryQueryLedger", "readDiscoverySourceHealth", "recordDiscoveryQueryRuns",
  "recordDiscoverySourceHealth", "resolveDiscoveryEventEntities", "resolveDiscoveryEventEntitiesOwned",
  "updateDiscoveryEventProcessing", "updateDiscoveryEventProcessingOwned",
  "upsertDiscoveryEntityCandidate", "upsertDiscoveryEvent", "commitUsCompanyRadarFundingUpdate",
  "replaceUsCompanyFundingBundle", "listWeeklyFinancingSubscriptions",
  "subscribeWeeklyFinancingEmail", "unsubscribeWeeklyFinancingEmail",
  "readCurrentFinancingTopicAssessments", "upsertFinancingTopicAssessments",
  "readFinancingReportManifest", "upsertFinancingReportManifest",
  "commitWeeklyFinancingBriefPublication", ...ENTRY_PRESENTATIONS
]));

const DATA_ACCESS_CAPABILITIES = Object.freeze({
  auditQuery: Object.freeze(AUDIT_QUERY),
  fundingRepair: Object.freeze(FUNDING_REPAIR),
  contentRelationCanary: Object.freeze(CONTENT_RELATION_CANARY),
  recommendationCanary: Object.freeze(RECOMMENDATION_CANARY),
  repairBackfill: Object.freeze(REPAIR_BACKFILL),
  personDuplicateMaintenance: Object.freeze(PERSON_DUPLICATE_MAINTENANCE),
  personEnrichmentEnqueue: Object.freeze(PERSON_ENRICHMENT_ENQUEUE),
  materialArchiveUpgrade: Object.freeze(MATERIAL_ARCHIVE_UPGRADE),
  reportRepair: Object.freeze(REPORT_REPAIR),
  jobCleanup: Object.freeze(JOB_CLEANUP),
  migrationLifecycle: Object.freeze(MIGRATION_LIFECYCLE),
  classificationHistoryMigration: Object.freeze(CLASSIFICATION_HISTORY_MIGRATION),
  financingRadarLegacyMigration: Object.freeze(FINANCING_RADAR_LEGACY_MIGRATION),
  usCompanyVersionRestore: Object.freeze(US_COMPANY_VERSION_RESTORE),
  smokeFixture: Object.freeze(SMOKE_FIXTURE),
  serverRuntime: Object.freeze(SERVER_RUNTIME),
  wikiApi: Object.freeze([
    ...LIFECYCLE,
    "readClientState", "readClientStateCore", "readWikiDirectorySummary",
    "readWikiDirectoryCompanyRootPage", "readWikiDirectoryCompanyPage", "readWikiDirectoryPage",
    "readEntryById", "readEntriesByNames", "readEntriesByType", "searchEntriesByText",
    "readSourcesByIds", "readSourceById", "readDraftById", "readDraftApprovalState",
    "readDraftApprovalContext", "readLatestEntryQualityDecision", "listEntryVersions",
    "getEntryVersion", "readAuthState", "writeAuthState", ...AUDIT
  ]),
  contentWorker: Object.freeze([
    ...LIFECYCLE, ...JOBS, ...CHECKPOINTS,
    "readClientState", "searchEntriesByText", "readEntriesByNames", "readEntriesByType",
    "readCompanyEntryRefs", "readEntryById", "deleteEntryRecord",
    "readIngestContext", "readEntrySourceState", "readDraftById", "readLatestCompanyDraftByTitle",
    "readDraftApprovalState", "readDraftApprovalContext", "rejectDraftRecord",
    "writeDraftRecord", "archiveDraftRecord", "commitBlockedDraftQualityDecision",
    "commitApprovedDraftState", "commitRegenerationDraftState", "commitIngestResultState",
    "readSourceById", "readSourcesByIds", "writeSourceRecord",
    "countEntriesBySourceId", "readSourceIdsLinkedToEntriesOrDrafts", "writeSourceVectorIndexState",
    "recordEntryVersion", "recordEntryVersionAndUpdatePointer", "readLatestEntryQualityDecision",
    "registerEntityIdentity", "findEntityAliasCandidates", "findEntityIdentifierCandidates",
    "recordEntityResolutionDecision", "readEntityIdentityMetrics", "splitEntityIdentityRedirect",
    "upsertEntityRelationship", "revokeEntityRelationship", "listEntityRelationships",
    "findEntityIdentityByResource", "commitPersonIdentityMerge", "commitPersonEnrichmentMutation",
    "updateCompanyPeopleLinks", "applyCompanyDirectoryClassification", "updateEntrySearchDocument",
    "updateCompanyAutoRemediationState", "updateCompanyProfileLineage",
    "readLintScanState", "readLintState", "readLintConfig", "writeLintState", "writeLintConfig",
    "readLintStatus", "commitLintApplyTarget",
    "readFactAuditTargets", "enqueueFactAuditJob", "enqueueRemediationJob",
    "readFactAuditStatusSnapshot", "readFactAuditRouting", "readFactAuditSnapshot",
    "readFactAuditResult", "readRemediationStatusSnapshot", "isRemediationReconciliationEnabled",
    "readRemediationTargets", "readRemediationFinding", "readRemediationSnapshot",
    "readRemediationResult", "persistRemediationResult", "persistFactAuditReview",
    "commitFactAuditFindingReview", "commitLintFindingResearch", "commitEntryMaintenancePatch",
    "enqueueClassificationJob", "enqueueClassificationRetry", "readCompanyDirectoryTaxonomy",
    "readCompanyCeoRecoveryState", "readCompanyCeoRecoveryPersons", "commitCompanyCeoRecovery",
    "readRadarModelBudget", "writeRadarModelBudget", "readRadarModelBudgetCandidate",
    "bindRadarModelBudgetIdentity", "claimFinancingRadarCandidateWork",
    "checkFinancingRadarCandidateWork", "checkpointFinancingRadarCandidateWork",
    "releaseFinancingRadarCandidateWork", "readRadarRelationBudgetBinding",
    "readRadarRemediationBudgetBinding", "readRadarCeoRecoveryBudgetBinding",
    "readRadarPersonEnrichmentBudgetBinding", "readRadarFactAuditBudgetBinding",
    "readRadarClassificationBudgetBinding", "readUsCompanyRadarState",
    "recordSourceProcessingAttempts", "listSourceProcessingAttempts",
    "openIndexModelBudget", "writeIndexModelBudget",
    "readIndustryResearchDraftReauditCandidates",
    "readCorpusFrontierCursor", "writeCorpusFrontierCursor", "readCorpusFrontierBatch",
    "readEntryRelationProjectionInput", "readUsCompanyById", "readUsCompanyFundingBundle",
    "readPaperById", "readCompanySimilarityEntries", ...ENTRY_PRESENTATIONS, ...AUDIT
  ]),
  maintenance: Object.freeze([
    ...LIFECYCLE, ...JOBS, ...CHECKPOINTS,
    ...MAINTENANCE_JOB_EXECUTION_CAPABILITIES,
    "readLintScanState", "readLintState", "readLintConfig", "writeLintState", "writeLintConfig",
    "readLintStatus", "commitLintApplyTarget",
    "readFactAuditTargets", "enqueueFactAuditJob",
    "enqueueRemediationJob", "readFactAuditStatusSnapshot", "readFactAuditRouting",
    "readFactAuditSnapshot", "readFactAuditResult", "readRemediationStatusSnapshot",
    "isRemediationReconciliationEnabled", "readRemediationTargets", "readRemediationFinding",
    "readRemediationSnapshot",
    "readRemediationResult", "persistRemediationResult", "persistFactAuditReview",
    "commitFactAuditFindingReview", "commitLintFindingResearch", "commitEntryMaintenancePatch",
    "readEntryById", "readEntriesByNames", "readEntriesByType", "readClientState", "readSourcesByIds",
    "readEntryRelationProjectionInput", "readUsCompanyById", "readUsCompanyFundingBundle",
    "readPaperById", "readCompanySimilarityEntries", "readCompanySimilarityCorpusVersion",
    "readUsCompanyRecords", "readUsCompanySources", "readUsCompanySourcesByCompanyIds",
    "readUsCompanySimilarityCorpusVersion", "listCompanySimilarityFeedback",
    "upsertCompanySimilarityFeedback", "readDraftArchivalCandidates", "archiveDraftRecord",
    "readCorpusFrontierCursor", "writeCorpusFrontierCursor", "readCorpusFrontierBatch",
    "readPersonDuplicateReviewState", "writePersonDuplicateReviewRun",
    "resolvePersonDuplicateReviewItem", "commitPersonIdentityMerge", ...AUDIT
  ]),
  cnRadar: Object.freeze([
    ...LIFECYCLE, ...JOBS, ...CHECKPOINTS,
    "claimRadarScanJob", "enqueueRadarScanJob", "deferRadarScanJob",
    "saveRadarScanArtifact",
    "readFinancingRadarState", "writeFinancingRadarScan", "commitFinancingRadarMutation",
    "patchFinancingRadarCandidate", "claimFinancingRadarCandidateWork",
    "checkFinancingRadarCandidateWork", "checkpointFinancingRadarCandidateWork",
    "releaseFinancingRadarCandidateWork", "readFinancingRadarStatusState",
    "readRadarDraftApprovalBinding", "readRadarModelBudget", "readRadarModelArtifact",
    "findRadarModelArtifact", "writeRadarModelArtifact", "writeRadarModelBudget",
    "bindRadarModelBudgetIdentity", "bindRadarCandidateModelBudgetIdentity",
    "claimFinancingRadarNotification", "completeFinancingRadarNotification",
    "readFinancingRadarNotificationStatus", "reconcileFinancingRadarNotification",
    "readFinancingRadarDrafts", "listExpiredDraftRadarCandidates", "archiveDraftRecord",
    "readDraftById", "readLatestCompanyDraftByTitle", "writeDraftRecord", "readEntryById", "readCompanyEntryRefs",
    "readSourcesByIds", "readUsCompanyRecords", "commitApprovedDraftState", "backfillRadarJobRecoveries",
    "readRadarJobRecoveries", "commitRadarJobRecovery", "deferRadarJobRecovery",
    "readRadarModelBudgetCandidate", "readRadarClassificationBudgetBinding",
    "readRadarCeoRecoveryBudgetBinding", "readRadarPersonEnrichmentBudgetBinding",
    "readRadarFactAuditBudgetBinding", "readRadarRelationBudgetBinding",
    "readRadarRemediationBudgetBinding", "writeLateRadarModelArtifact", ...AUDIT
  ]),
  overseasRadar: Object.freeze([
    ...LIFECYCLE, ...JOBS, ...CHECKPOINTS,
    "readRecentUsCompanyRadarRuns", "readUsCompanyRadarCandidate", "readUsCompanyRadarState",
    "readUsCompanyRadarStatusState", "readUsCompanyEvidenceArchiveInput", "writeUsCompanyRadarState",
    "commitUsCompanyRadarCandidate", "claimDiscoveryEvents", "commitDiscoveryEventModelExecution", "readDiscoveryEventByKey",
    "readDiscoveryEntityIdentityMatches", "readDiscoveryEventMetrics", "readDiscoveryQueryLedger",
    "readDiscoverySourceHealth", "recordDiscoveryQueryRuns", "recordDiscoverySourceHealth",
    "resolveDiscoveryEventEntities", "resolveDiscoveryEventEntitiesOwned",
    "updateDiscoveryEventProcessing", "updateDiscoveryEventProcessingOwned",
    "upsertDiscoveryEntityCandidate", "upsertDiscoveryEvent", "readUsCompanyRecords",
    "readUsCompanyDirectoryRecords",
    "readUsCompanyById", "readUsCompanySources", "upsertUsCompanyRecord",
    "commitUsCompanyPublish", "commitUsCompanyRadarFundingUpdate", "recordUsCompanyVersion",
    "replaceUsCompanySupport", "readUsCompanyFundingBundle", "replaceUsCompanyFundingBundle",
    "recordSourceProcessingAttempts", "listSourceProcessingAttempts",
    ...AUDIT
  ]),
  reporting: Object.freeze([
    ...LIFECYCLE, ...JOBS, ...CHECKPOINTS,
    "listWeeklyFinancingSubscriptions", "subscribeWeeklyFinancingEmail",
    "unsubscribeWeeklyFinancingEmail", "readCurrentFinancingTopicAssessments",
    "upsertFinancingTopicAssessments", "readFinancingReportManifest",
    "upsertFinancingReportManifest", "readEntriesByType", "readEntryById", "readSourcesByIds",
    "readClientState", "readCompanyEntryRefs", "readFinancingRadarState", "readUsCompanyRadarState",
    "readUsCompanyRecords", "readUsCompanyDirectoryRecords", "readUsCompanySourcesByCompanyIds",
    "writeDraftRecord", "commitApprovedDraftState",
    "commitWeeklyFinancingBriefPublication", ...ENTRY_PRESENTATIONS, ...AUDIT
  ])
});

function createWikiApiDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.wikiApi, repositories);
}

function createAuditQueryDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.auditQuery, repositories);
}

function createFundingRepairDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.fundingRepair, repositories);
}

function createContentRelationCanaryDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.contentRelationCanary, repositories);
}

function createRecommendationCanaryDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.recommendationCanary, repositories);
}

function createRepairBackfillDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.repairBackfill, repositories);
}

function createPersonDuplicateMaintenanceDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.personDuplicateMaintenance, repositories);
}

function createPersonEnrichmentEnqueueDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.personEnrichmentEnqueue, repositories);
}

function createMaterialArchiveUpgradeDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.materialArchiveUpgrade, repositories);
}

function createReportRepairDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.reportRepair, repositories);
}

function createJobCleanupDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.jobCleanup, repositories);
}

function createMigrationLifecycleDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.migrationLifecycle, repositories);
}

function createClassificationHistoryMigrationDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.classificationHistoryMigration, repositories);
}

function createFinancingRadarLegacyMigrationDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.financingRadarLegacyMigration, repositories);
}

function createUsCompanyVersionRestoreDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.usCompanyVersionRestore, repositories);
}

function createSmokeFixtureDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.smokeFixture, repositories);
}

function createServerRuntimeDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.serverRuntime, repositories);
}

function createContentWorkerDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.contentWorker, repositories);
}

function createMaintenanceDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.maintenance, repositories);
}

function createCnRadarDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.cnRadar, repositories);
}

function createOverseasRadarDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.overseasRadar, repositories);
}

function createReportingDataAccess(repositories) {
  return createCapabilityView(DATA_ACCESS_CAPABILITIES.reporting, repositories);
}

module.exports = {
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
};
