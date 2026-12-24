const { createPostgresIndexModelBudgetStore } = require("./indexing/postgres-index-model-budget-store.js");
const { initializeStandaloneIndexBudget } = require("../../ingest/material/index-model-budget-identity.js");
const { createPostgresFactAuditStatusStore } = require("./quality/postgres-fact-audit-status-store.js");
const { createPostgresRemediationResultStore } = require("./quality/postgres-remediation-result-store.js");
const { createPostgresFactAuditReviewStore } = require("./quality/postgres-fact-audit-review-store.js");
const { createPostgresLintResearchStore } = require("./quality/postgres-lint-research-store.js");
const { createPostgresFactAuditStore } = require("./quality/postgres-fact-audit-store.js");
const { prepareFinancingPublicationLinks } = require("../../radar-company/financing-publication-link.js");
const { suppressRadarCandidatesForDeletedEntry } = require("../../radar-company/auto-ingest-suppression.js");
const { getRuntimeEnvValue, getTaskArtifactConfig, getIndexModelBudgetConfig } = require("../../shared/runtime-config.js");
const { investmentFieldTaxonomy: defaultInvestmentFieldTaxonomy } = require("../../shared/shared-config.js");
const {
  normalizePersonEntryDerivedFields
} = require("./postgres-entry-storage-preparation-service.js");
const { createPostgresWikiPoolLifecycle } = require("./postgres-wiki-pool-lifecycle.js");
const { assemblePostgresWikiStoreApi } = require("./wiki-store/postgres-wiki-store-api-assembler.js");
const { createPostgresStateReadStore } = require("./postgres-state-read-store.js");
const { createPostgresWikiDirectoryAccess } = require("./postgres-wiki-directory-access.js");
const { createPostgresLintApplyTargetWriter } = require("./postgres-lint-apply-target-writer.js");
const {
  PostgresEntityIdentityStore
} = require("./identity/postgres-entity-identity-store.js");
const {
  PostgresEntityRelationshipStore
} = require("./identity/postgres-entity-relationship-store.js");
const {
  createPostgresPersonIdentityMergeStore
} = require("./identity/postgres-person-identity-merge-store.js");
const { buildEntryVersionId } = require("./postgres-entry-version-id.js");
const { writeEntryVersionWithClient } = require("./postgres-entry-version-writer.js");
const {
  upsertIndustryReportWithClient,
  updateIndustryReportReferenceWithClient
} = require("./postgres-industry-report-store.js");
const { createPostgresUsCompanyDiscoveryEventStore } = require("./us-company/postgres-us-company-discovery-event-store.js");
const { createPostgresUsCompanyStore } = require("./postgres-us-company-store.js");
const { createPostgresUsCompanyFundingStore } = require("./postgres-us-company-funding-store.js");
const {
  createPostgresEntryWriteStore,
  upsertEntryWithClient: upsertEntryWithClientRaw
} = require("./postgres-entry-write-store.js");
const {
  upsertEntryDirectoryCategoriesWithClient,
} = require("./postgres-entry-directory-category-store.js");
const { createPostgresEntryCommitStore } = require("./postgres-entry-commit-store.js");
const {
  createPostgresCompanyCeoRecoveryStore
} = require("./person/postgres-company-ceo-recovery-store.js");
const {
  createPostgresPersonEnrichmentStore
} = require("./person/postgres-person-enrichment-store.js");
const {
  createPostgresPersonMaintenanceStore
} = require("./person/postgres-person-maintenance-store.js");
const {
  createPostgresPersonDuplicateReviewStore
} = require("./person/postgres-person-duplicate-review-store.js");
const { createPostgresEntryCommandStores } = require("./wiki-store/postgres-entry-command-store-composition.js");
const { createPostgresIngestContextStore } = require("./wiki-store/postgres-ingest-context-store.js");
const {
  createPostgresEntryReadStore,
  upsertSourceWithClient,
  createPostgresDraftStore,
  upsertDraftWithClient: upsertDraftWithClientRaw
} = require("./postgres-core-data-store.js");
const {
  createPostgresWikiCoreStores,
  createQualityDecisionCommandStore
} = require("./wiki-store/postgres-wiki-core-store-composition.js");
const {
  createPostgresRadarStore
} = require("./postgres-radar-store.js");
const {
  createPostgresFinancingRadarNotificationStore
} = require("./radar/postgres-financing-radar-notification-store.js");
const {
  createPostgresLintStore,
  replaceLintStateWithClient: replaceLintStateWithClientRaw
} = require("./postgres-lint-store.js");
const {
  findMatchingCompanyEntry,
  mergeCommittedCompanyEntry,
  mergeCommittedPersonEntry,
  reassignRelatedEntryToCommittedCompany,
  normalizeSourceUsageForCommittedEntry
} = require("./postgres-entry-merge-utils.js");
const {
  dateOrNull,
  stableHash,
  upsertPipelineItemWithClient
} = require("./postgres-wiki-utils.js");

function createPostgresWikiStore({
  databaseUrl = "",
  artifactLimits = getTaskArtifactConfig(),
  indexBudgetPolicy = getIndexModelBudgetConfig(),
  role = "wiki",
  appendAuditEvent = async () => {},
  entryContentStore = null,
  entryStoragePreparer = null,
  entryContentInlineMaxChars = Number(getRuntimeEnvValue("ENTRY_CONTENT_INLINE_MAX_CHARS") || 4000),
  investmentFieldTaxonomy = defaultInvestmentFieldTaxonomy } = {}) {
  const { getPool, ensureSchema, checkReadiness, readPoolMetrics, query, withClient, close, isEnabled } = createPostgresWikiPoolLifecycle({ databaseUrl, role });
  const {
    auditStore, outboxStore, qualityDecisionStore, authStateStore, entryVersionStore,
    writeSourceVectorIndexState, sourceStore, weeklyFinancingSubscriptionStore,
    knowledgeOperations, pipelineCheckpointStore, usCompanyRadarStore,
    usCompanyApi, usCompanyFundingApi, usCompanyDiscoveryApi, industryReportStore,
    prepareEntryForStorage, industryProspectusStore, jobStore
  } = createPostgresWikiCoreStores({
    query, withClient, getPool, ensureSchema, entryContentStore, entryStoragePreparer,
    entryContentInlineMaxChars, createNativeUsCompanyApis
  });
  const stateReadStore = createPostgresStateReadStore({
    getPool,
    ensureSchema,
    readFinancingRadarState: (...args) => radarStore.readFinancingRadarState(...args),
    readFinancingRadarMeta: (...args) => radarStore.readFinancingRadarMeta(...args),
    readCompanyDirectoryTaxonomy: (...args) => directoryAccess.readDirectoryTaxonomy(...args),
    readAuthState: (...args) => authStateStore.readAuthState(...args),
    readLintState: (...args) => lintStore.readLintState(...args),
    readLintCompactState: (...args) => lintStore.readLintCompactState(...args)
  });
  const readState = (...args) => stateReadStore.readState(...args), readClientState = (...args) => stateReadStore.readClientState(...args);
  const readClientStateCore = (...args) => stateReadStore.readClientStateCore(...args);
  const directoryAccess = createPostgresWikiDirectoryAccess({
    query,
    withClient,
    investmentFieldTaxonomy,
    stableHash
  });
  const writeIndustryReportRecord = (...args) => industryReportStore.writeIndustryReportRecord(...args);
  const hydrateIndustryReportEntry = (...args) => industryReportStore.hydrateIndustryReportEntry(...args);
  const upsertPaper = (...args) => industryReportStore.upsertPaper(...args);
  const readPaperById = (...args) => industryReportStore.readPaperById(...args);
  const upsertPaperSource = (...args) => industryReportStore.upsertPaperSource(...args);
  const listPaperSources = (...args) => industryReportStore.listPaperSources(...args);
  const findReusablePaperSourceByUrl = (...args) => industryReportStore.findReusablePaperSourceByUrl(...args);
  const upsertProspectus = (...args) => industryProspectusStore.upsertProspectus(...args);
  const readProspectusById = (...args) => industryProspectusStore.readProspectusById(...args);
  const upsertProspectusSource = (...args) => industryProspectusStore.upsertProspectusSource(...args);
  const listProspectusSources = (...args) => industryProspectusStore.listProspectusSources(...args);
  const findReusableProspectusSourceByUrl = (...args) => industryProspectusStore.findReusableProspectusSourceByUrl(...args);
  const replaceProspectusResearchBundle = (...args) => industryProspectusStore.replaceProspectusResearchBundle(...args);
  const readProspectusResearchBundle = (...args) => industryProspectusStore.readProspectusResearchBundle(...args);
  const readDirectoryTaxonomy = directoryAccess.readDirectoryTaxonomy;
  const commitCompanyDirectoryTaxonomy = directoryAccess.commitCompanyDirectoryTaxonomy;
  const rebuildEntryDirectoryCategories = (...args) => directoryAccess.rebuildEntryDirectoryCategories(...args);
  const upsertEntryWithClient = async (client, entry) => {
    return directoryAccess.upsertEntryWithDirectoryCategories(
      client,
      entry,
      (tx, value) => upsertEntryWithClientRaw(tx, value, { stableHash, dateOrNull })
    );
  }
  const readWikiDirectorySummary = (...args) => directoryAccess.readWikiDirectorySummary(...args);
  const readWikiDirectoryCompanyRootPage = (...args) => directoryAccess.readWikiDirectoryCompanyRootPage(...args);
  const readWikiDirectoryCompanyPage = (...args) => directoryAccess.readWikiDirectoryCompanyPage(...args);
  const readWikiDirectoryPage = (...args) => directoryAccess.readWikiDirectoryPage(...args);
  const entryReadStore = createPostgresEntryReadStore({
    query,
    entryContentStore,
    hydrateIndustryReportEntry,
    normalizePersonEntryDerivedFields
  });
  const readEntryById = (...args) => entryReadStore.readEntryById(...args);
  const readEntriesByNames = (...args) => entryReadStore.readEntriesByNames(...args);
  const readCompanyEntryRefs = (...args) => entryReadStore.readCompanyEntryRefs(...args);
  const searchEntriesByText = (...args) => entryReadStore.searchEntriesByText(...args);
  const entryWriteApi = createEntryWriteApi({
    storeOptions: {
      query, withClient, entryContentStore, prepareEntryForStorage, writeIndustryReportRecord,
      hydrateIndustryReportEntry, upsertSourceWithClient,
      prepareRadarDeletionSuppression: suppressRadarCandidatesForDeletedEntry,
      readCompanyDirectoryTaxonomy: readDirectoryTaxonomy,
      upsertEntryDirectoryCategoriesWithClient, stableHash, dateOrNull
    },
    deleteUsCompanyRecord: usCompanyApi.deleteUsCompanyRecord
  });
  const {
    ignoreEntrySourceWarning, removeEntrySourceRef,
    replaceEntrySourceLinks, deleteEntryRecord
  } = entryWriteApi;
  const readSourcesByIds = (...args) => sourceStore.readSourcesByIds(...args);
  const readSourceById = (...args) => sourceStore.readSourceById(...args);
  const writeSourceRecord = (...args) => sourceStore.writeSourceRecord(...args);
  const countEntriesBySourceId = (...args) => sourceStore.countEntriesBySourceId(...args);
  const readSourceIdsLinkedToEntriesOrDrafts = (...args) => sourceStore.readSourceIdsLinkedToEntriesOrDrafts(...args);
  const readIngestContext = createPostgresIngestContextStore({
    query,
    readCompanyDirectoryTaxonomy: readDirectoryTaxonomy,
    readActiveSourcesByFingerprints: sourceStore.readActiveSourcesByFingerprints
  }).readIngestContext;
  const {
    readUsCompanyRadarState, readUsCompanyRadarCandidate, readUsCompanyRadarStatusState, readRecentUsCompanyRadarRuns,
    readUsCompanyEvidenceArchiveInput, writeUsCompanyRadarState, commitUsCompanyRadarCandidate
  } = usCompanyRadarStore;
  const upsertDraftWithClient = (client, draft) => upsertDraftWithClientRaw(client, draft, { stableHash, dateOrNull });
  const qualityDecisionCommandStore = createQualityDecisionCommandStore({ withClient, upsertDraftWithClient, qualityDecisionStore });
  const commitLintApplyTarget = createLintApplyRuntime({
    withClient, upsertEntryWithClient, prepareEntryForStorage, stableHash, dateOrNull
  });
  const indexBudgetStore = createPostgresIndexModelBudgetStore({ withClient, artifactLimits,
    initializeStandaloneBudget: options => initializeStandaloneIndexBudget({ ...options, policy: indexBudgetPolicy }) });
  const radarStore = createPostgresRadarStore({
    artifactLimits,
    query,
    withClient,
    getPool,
    ensureSchema,
    stableHash,
    dateOrNull
  });
  const radarNotificationStore = createPostgresFinancingRadarNotificationStore({ query });
  const readFinancingRadarNotificationStatus = (...args) => radarNotificationStore.readFinancingRadarNotificationStatus(...args);
  const reconcileFinancingRadarNotification = (...args) => radarNotificationStore.reconcileFinancingRadarNotification(...args);
  const claimFinancingRadarNotification = (...args) => radarNotificationStore.claimFinancingRadarNotification(...args);
  const completeFinancingRadarNotification = (...args) => radarNotificationStore.completeFinancingRadarNotification(...args);
  const seedFinancingRadarNotificationClaims = (...args) => radarNotificationStore.seedFinancingRadarNotificationClaims(...args);
  const factAuditStore = { ...createPostgresFactAuditStatusStore({ query }), ...createPostgresFactAuditStore({ withClient }), ...createPostgresFactAuditReviewStore({ withClient }) };
  const remediationResultStore = createPostgresRemediationResultStore({ withClient, prepareEntryForStorage, upsertEntryWithClient });
  const lintStore = createPostgresLintStore({
    query,
    withClient,
    getPool,
    ensureSchema,
    replaceLintStateWithClient: replaceLintStateWithClientRaw,
    dateOrNull
  });
  const lintResearchStore = createPostgresLintResearchStore({ withClient });
  const readLintScanState = (...args) => lintStore.readLintScanState(...args);
  const readLintState = (...args) => lintStore.readLintState(...args);
  const readLintConfig = (...args) => lintStore.readLintConfig(...args);
  const writeLintState = (...args) => lintStore.writeLintState(...args);
  const writeLintConfig = (...args) => lintStore.writeLintConfig(...args);
  const readLintStatus = (...args) => lintStore.readLintStatus(...args);
  const draftStore = createPostgresDraftStore({
    query,
    withClient,
    readSourcesByIds,
    readCompanyDirectoryTaxonomy: readDirectoryTaxonomy,
    upsertSourceWithClient,
    upsertPipelineItemWithClient,
    stableHash,
    dateOrNull
  });
  const readDraftById = (...args) => draftStore.readDraftById(...args);
  const readLatestCompanyDraftByTitle = (...args) => draftStore.readLatestCompanyDraftByTitle(...args);
  const writeDraftRecord = (...args) => draftStore.writeDraftRecord(...args);
  const archiveDraftRecord = (...args) => draftStore.archiveDraftRecord(...args);
  const readIndustryResearchDraftReauditCandidates = (...args) => draftStore.readIndustryResearchDraftReauditCandidates(...args);
  const readFinancingRadarDrafts = (...args) => draftStore.readFinancingRadarDrafts(...args);
  const readDraftArchivalCandidates = (...args) => draftStore.readDraftArchivalCandidates(...args);
  const rejectDraftRecord = (...args) => draftStore.rejectDraftRecord(...args);
  const readDraftApprovalState = (...args) => draftStore.readDraftApprovalState(...args), readDraftApprovalContext = (...args) => draftStore.readDraftApprovalContext(...args);
  const entryCommitStore = createPostgresEntryCommitStore({
    withClient,
    prepareRadarPublicationLinks: prepareFinancingPublicationLinks,
    readEntryById,
    readCompanySimilarityEntries: entryReadStore.readCompanySimilarityEntries,
    readSourcesByIds,
    prepareEntryForStorage,
    upsertEntryWithClient,
    upsertIndustryReportWithClient,
    upsertSourceWithClient,
    upsertDraftWithClient,
    upsertPipelineItemWithClient,
    recordEntryVersionWithClient: writeEntryVersionWithClient,
    appendOutboxEventWithClient: (client, event) => outboxStore.appendEventWithClient(client, event),
    appendQualityDecisionWithClient: (client, decision) => qualityDecisionStore.appendDecisionWithClient(client, decision),
    appendAuditEventWithClient: (client, event) => auditStore.recordAuditEventWithClient(client, event),
    stableHash,
    dateOrNull
  });
  const commitApprovedDraftState = (...args) => entryCommitStore.commitApprovedDraftState(...args);
  const readEntrySourceState = (...args) => entryCommitStore.readEntrySourceState(...args);
  const commitRegenerationDraftState = (...args) => entryCommitStore.commitRegenerationDraftState(...args);
  const commitIngestResultState = (...args) => entryCommitStore.commitIngestResultState(...args);
  const companyCeoRecoveryStore = createPostgresCompanyCeoRecoveryStore({
    withClient,
    prepareEntryForStorage,
    upsertEntryWithClient,
    upsertIndustryReportWithClient
  });
  const personEnrichmentStore = createPostgresPersonEnrichmentStore({
    query,
    withClient,
    readEntryById,
    prepareEntryForStorage,
    upsertEntryWithClient,
    upsertIndustryReportWithClient
  });
  const personMaintenanceStore = createPostgresPersonMaintenanceStore({
    query,
    withClient,
    prepareEntryForStorage,
    upsertEntryWithClient,
    upsertIndustryReportWithClient
  });
  const personDuplicateReviewStore = createPostgresPersonDuplicateReviewStore({ query });
  const identityStores = createIdentityStores({ query, withClient, auditStore, prepareEntryForStorage, upsertEntryWithClient, upsertIndustryReportWithClient, upsertSourceWithClient });
  const entryCommandStores = createPostgresEntryCommandStores({
    withClient, prepareEntryForStorage, upsertEntryWithClient,
    upsertSourceWithClient: (client, source) => upsertSourceWithClient(client, source, { stableHash, dateOrNull }),
    upsertIndustryReportWithClient, updateIndustryReportReferenceWithClient,
    recordEntryVersionWithClient: writeEntryVersionWithClient,
    outboxStore, auditStore, appendAuditEvent, fallbackTaxonomy: investmentFieldTaxonomy,
    writeDraftRecord, commitApprovedDraftState
  });
  return assemblePostgresWikiStoreApi({
    indexBudgetStore,
    ensureSchema, checkReadiness, readPoolMetrics, query, withClient, close, readState, readClientState, readClientStateCore, jobStore,
    rebuildEntryDirectoryCategories, readDirectoryTaxonomy, commitCompanyDirectoryTaxonomy,
    readWikiDirectorySummary, readWikiDirectoryCompanyRootPage, readWikiDirectoryCompanyPage, readWikiDirectoryPage,
    upsertPaper, readPaperById, upsertPaperSource, listPaperSources, findReusablePaperSourceByUrl,
    upsertProspectus, readProspectusById, upsertProspectusSource, listProspectusSources, findReusableProspectusSourceByUrl,
    replaceProspectusResearchBundle, readProspectusResearchBundle,
    weeklyFinancingSubscriptionStore, knowledgeOperations, pipelineCheckpointStore, entryReadStore, readEntryById,
    ignoreEntrySourceWarning, removeEntrySourceRef, replaceEntrySourceLinks, deleteEntryRecord, readEntriesByNames, readCompanyEntryRefs, searchEntriesByText,
    readSourcesByIds, readSourceById, writeSourceRecord, writeSourceVectorIndexState, countEntriesBySourceId, readSourceIdsLinkedToEntriesOrDrafts,
    readIngestContext, readDraftById, readLatestCompanyDraftByTitle, writeDraftRecord, archiveDraftRecord, readIndustryResearchDraftReauditCandidates, readFinancingRadarDrafts, readDraftArchivalCandidates, rejectDraftRecord, readDraftApprovalState, readDraftApprovalContext, commitApprovedDraftState,
    readEntrySourceState, commitRegenerationDraftState, commitIngestResultState,
    qualityDecisionStore,
    qualityDecisionCommandStore,
    authStateStore,
    companyCeoRecoveryStore,
    personEnrichmentStore,
    personMaintenanceStore,
    personDuplicateReviewStore,
    ...identityStores,
    ...entryCommandStores,
    radarStore,
    readFinancingRadarNotificationStatus, claimFinancingRadarNotification, completeFinancingRadarNotification,
    reconcileFinancingRadarNotification, seedFinancingRadarNotificationClaims,
    readUsCompanyRadarCandidate, readUsCompanyRadarState, readRecentUsCompanyRadarRuns, readUsCompanyRadarStatusState,
    readUsCompanyEvidenceArchiveInput, writeUsCompanyRadarState, commitUsCompanyRadarCandidate,
    usCompanyApi, usCompanyDiscoveryApi, usCompanyFundingApi,
    factAuditStore, remediationResultStore, lintResearchStore, commitLintApplyTarget, readLintScanState, readLintState,
    readLintConfig, writeLintState, writeLintConfig, readLintStatus,
    entryVersionStore, auditStore, isEnabled
  });
}

function createIdentityStores({ query, withClient, auditStore, prepareEntryForStorage, upsertEntryWithClient, upsertIndustryReportWithClient, upsertSourceWithClient }) {
  const audit = auditStore.recordAuditEventWithClient;
  return {
    entityIdentityStore: new PostgresEntityIdentityStore({
      query,
      withClient,
      recordAuditEventWithClient: audit
    }),
    entityRelationshipStore: new PostgresEntityRelationshipStore({
      query,
      withClient,
      recordAuditEventWithClient: audit
    }),
    personIdentityMergeStore: createPostgresPersonIdentityMergeStore({
      withClient,
      prepareEntryForStorage,
      upsertEntryWithClient,
      upsertIndustryReportWithClient,
      upsertSourceWithClient,
      recordEntryVersionWithClient: writeEntryVersionWithClient,
      appendAuditEventWithClient: audit,
      stableHash,
      dateOrNull
    })
  };
}

function createLintApplyRuntime({ withClient, upsertEntryWithClient, prepareEntryForStorage, stableHash, dateOrNull }) {
  const replaceLintStateWithClient = (client, lintState) => replaceLintStateWithClientRaw(client, lintState, {
    dateOrNull
  });
  const writer = createPostgresLintApplyTargetWriter({
    withClient,
    upsertSourceWithClient,
    upsertEntryWithClient,
    upsertIndustryReportWithClient,
    replaceLintStateWithClient,
    prepareEntryForStorage,
    stableHash,
    dateOrNull
  });
  return (...args) => writer.commitLintApplyTarget(...args);
}

function createNativeUsCompanyApis({ query, withClient }) {
  const usCompanyStore = createPostgresUsCompanyStore({ query, withClient, stableHash, dateOrNull });
  const usCompanyFundingStore = createPostgresUsCompanyFundingStore({ query, withClient });
  const usCompanyApi = createStoreDelegates(usCompanyStore, [
    "readUsCompanyRecords", "searchUsCompanyRecords", "readUsCompanyDirectoryRecords", "readUsCompanyDirectoryPage", "readUsCompanyReferenceCode", "readUsCompanyById", "readUsCompanySources", "readUsCompanySourcesByCompanyIds", "readUsCompanyVersions",
    "readUsCompanySimilarityCorpusVersion",
    "listUsCompanyVersions", "getUsCompanyVersion", "upsertUsCompanyRecord", "recordUsCompanyVersion",
    "commitUsCompanyProfileV2Backfill",
    "commitUsCompanyPublish", "commitUsCompanyFundingCorrection", "commitUsCompanyFundingParticipantRepair", "commitUsCompanyRadarFundingUpdate", "commitUsCompanySourceSupplement", "replaceUsCompanySupport", "deleteUsCompanyRecord"
  ]);
  const usCompanyFundingApi = createStoreDelegates(usCompanyFundingStore, [
    "readUsCompanyFundingBundle", "replaceUsCompanyFundingBundle", "reconcileUsCompanyInvestorRegistry"
  ]);
  const usCompanyDiscoveryApi = createUsCompanyDiscoveryStoreApi({ query, withClient });
  return { usCompanyApi, usCompanyFundingApi, usCompanyDiscoveryApi };
}

function createEntryWriteApi({ storeOptions, deleteUsCompanyRecord }) {
  const store = createPostgresEntryWriteStore(storeOptions);
  return {
    writeEntryRecord: (...args) => store.writeEntryRecord(...args),
    ignoreEntrySourceWarning: (...args) => store.ignoreEntrySourceWarning(...args),
    removeEntrySourceRef: (...args) => store.removeEntrySourceRef(...args),
    replaceEntrySourceLinks: (...args) => store.replaceEntrySourceLinks(...args),
    deleteEntryRecord: async (entryId, ...args) => {
      const result = await store.deleteEntryRecord(entryId, ...args);
      if (result?.ok) await deleteUsCompanyRecord(entryId).catch(() => {});
      return result;
    }
  };
}

function createUsCompanyDiscoveryStoreApi({ query, withClient }) {
  return createStoreDelegates(createPostgresUsCompanyDiscoveryEventStore({ query, withClient }), [
    "claimDiscoveryEvents", "commitDiscoveryEventModelExecution",
    "readDiscoveryEventByKey", "readDiscoveryEventMetrics",
    "readDiscoveryEntityIdentityMatches",
    "readDiscoveryQueryLedger", "readDiscoverySourceHealth",
    "recordDiscoveryQueryRuns", "recordDiscoverySourceHealth",
    "resolveDiscoveryEventEntities", "resolveDiscoveryEventEntitiesOwned",
    "updateDiscoveryEventProcessing", "updateDiscoveryEventProcessingOwned",
    "upsertDiscoveryEntityCandidate", "upsertDiscoveryEvent"
  ]);
}

function createStoreDelegates(store, methodNames = []) {
  return Object.fromEntries(methodNames.map((name) => [name, (...args) => store[name](...args)]));
}

module.exports = {
  createPostgresWikiStore,
  stableHash,
  buildEntryVersionId,
  _test: {
    findMatchingCompanyEntry,
    mergeCommittedCompanyEntry,
    mergeCommittedPersonEntry,
    reassignRelatedEntryToCommittedCompany,
    normalizeSourceUsageForCommittedEntry,
    normalizePersonEntryDerivedFields
  }
};
