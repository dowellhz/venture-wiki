"use strict";

const {
  buildRegenerationMaterialText,
  hydrateArchivedUploadedText,
  selectUsableSourceText,
  sortSourcesByTrustPriority,
  clonePlainObject
} = require("./entry-workflow-foundation-dependencies.js");
const {
  createCompanyProfileV2RuntimeOptions
} = require("../shared-company/company-profile-mode-service.js");

function createEntryWorkflowRegenerationContext({
  workflowDependencies,
  workflowRepository,
  legacyActionStateAdapters,
  readWorkflowResponseState,
  canUseRegenerationRepository,
  sourceHelpers,
  draftNormalizer,
  companyEvidenceService,
  approveDraftInState,
  traceApprovalSectionState,
  options
} = {}) {
  const {
    companySummaryGuard,
    companyIntroRestoreService,
    fieldSupplementService,
    regenerationEvidenceService,
    regenerationDraftBuilder,
    regenerationDraftQueueService,
    regenerationAutoApprovalService,
    regenerationCompareService,
    regenerationMaterialBuilder,
    buildCurrentEntrySource: currentEntrySourceBuilder,
    regenerationSourceHydrationService: dependencySourceHydrationService,
    regenerationPersistenceService,
    companyEvidenceSyncService,
    regenerationSourceRelevanceService
  } = workflowDependencies;
  const {
    readState,
    writeState,
    appendAuditEvent,
    modelAnalysisService,
    minParsedTextLength,
    id,
    now,
    cleanText,
    isUsableSourcePage,
    normalizeWikiText,
    normalizeCompanyIntroText,
    ensureDetailedCompanyIntro,
    selectSectionsForAnalysis,
    syncCompanyIntroSection,
    normalizeSections,
    documentExtractionService,
    materialArchive,
    materialVectorIndexer,
    qaService,
    crawlerService,
    postgresWikiStore,
    enqueuePersistedJob,
    companyProfileV2Config,
    eventBus,
    sourceProcessingService,
    citationEvidenceService
  } = options;
  const regenerationSourceHydrationService = options.regenerationSourceHydrationService
    || dependencySourceHydrationService
    || createUnavailableSourceHydrationService;
  const {
    buildSafeRegenerationSummary,
    looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection,
    looksLikeCompanyOneLineIntro,
    firstUsefulSentence,
    firstUsefulCompanyIntroSentence,
    sanitizePublishedCompanySummary
  } = companySummaryGuard({ normalizeWikiText });
  const companyProfileV2Options = createCompanyProfileV2RuntimeOptions({
    config: companyProfileV2Config,
    appendAuditEvent,
    library: "company"
  });
  const { synchronizePublishedCompanyEvidence } = companyEvidenceSyncService({
    companyEvidenceService,
    citationEvidenceService,
    companyProfileV2Options
  });
  const {
    sanitizePublishedCompanyIntroAfterRegeneration,
    restoreMergedCompanyIntro
  } = companyIntroRestoreService({
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeSections,
    looksLikeCompanyOneLineIntro,
    looksLikeCompanyIntroTemplateDump,
    firstUsefulCompanyIntroSentence,
    sanitizePublishedCompanySummary
  });
  const { maybeSupplementLowQualityFields } = fieldSupplementService({
    crawlerService,
    modelAnalysisService,
    appendAuditEvent,
    id,
    now
  });
  const { filterRegenerationSourcePages } = typeof regenerationSourceRelevanceService === "function"
    ? regenerationSourceRelevanceService({ modelAnalysisService, appendAuditEvent })
    : { filterRegenerationSourcePages: async ({ sources = [] } = {}) => sources };
  const {
    buildQaExtractionEvidence,
    appendRegenerationCoverageAudit
  } = regenerationEvidenceService({
    qaService,
    normalizeWikiText,
    appendAuditEvent
  });
  const { buildRegenerationDraftData } = regenerationDraftBuilder({
    selectSectionsForAnalysis,
    buildSafeRegenerationSummary,
    normalizeCompanyIntroText,
    normalizeWikiText,
    ensureDetailedCompanyIntro,
    looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection,
    companyEvidenceService,
    companyProfileV2Options
  });
  const {
    buildRegenerationMaterial,
    updateRegenerationMaterialSources
  } = regenerationMaterialBuilder({ now });
  const { queueRegenerationDraft } = regenerationDraftQueueService({
    id,
    now,
    minParsedTextLength,
    syncCompanyIntroSection,
    draftNormalizer,
    appendAuditEvent,
    eventBus,
    traceApprovalSectionState
  });
  const { buildAndAuditRegenerationCompare } = regenerationCompareService({
    now,
    appendAuditEvent
  });
  const { maybeAutoApproveRegenerationDraft } = regenerationAutoApprovalService({
    approveDraftInState,
    appendRegenerationCoverageAudit,
    sanitizePublishedCompanyIntroAfterRegeneration,
    stateWriter: legacyActionStateAdapters.stateWriter
  });
  const {
    mergeClientRegenerateSources,
    resolvePendingUploadedSources,
    hydrateManualUrlSources
  } = regenerationSourceHydrationService({
    documentExtractionService,
    materialArchive,
    materialVectorIndexer,
    workflowRepository,
    stateWriter: legacyActionStateAdapters.stateWriter,
    crawlerService,
    minParsedTextLength,
    now,
    cleanText,
    normalizeWikiText,
    normalizeRegenerateSource: sourceHelpers.normalizeRegenerateSource,
    hasPendingUploadedFile: sourceHelpers.hasPendingUploadedFile,
    firstSourceUrl: sourceHelpers.firstSourceUrl,
    summarizeSourceText: sourceHelpers.summarizeSourceText,
    selectUsableSourceText,
    detectCompanyMismatch: sourceHelpers.detectCompanyMismatch,
    enqueuePersistedJob,
    appendAuditEvent,
    sourceProcessingService
  });
  const {
    readRegenerationState,
    persistRegenerationState
  } = regenerationPersistenceService({
    postgresWikiStore,
    readWorkflowResponseState,
    appendAuditEvent,
    writeState,
    readState,
    approveDraftInState,
    appendRegenerationCoverageAudit,
    sanitizePublishedCompanyIntroAfterRegeneration,
    synchronizePublishedCompanyEvidence,
    companyProfileV2Options,
    allowLocalStateFallback: options.allowLocalStateFallback !== false,
    canUseRegenerationRepository
  });
  return {
    approvalContentHelpers: {
      sanitizePublishedCompanySummary,
      looksLikeCompanyIntroTemplateDump,
      firstUsefulSentence,
      restoreMergedCompanyIntro,
      sanitizePublishedCompanyIntroAfterRegeneration
    },
    regenerationCommandDeps: {
      readRegenerationState,
      wikiRepository: workflowDependencies.wikiRepository,
      mergeClientRegenerateSources,
      normalizeRegenerateSource: sourceHelpers.normalizeRegenerateSource,
      resolvePendingUploadedSources,
      hydrateManualUrlSources,
      hydrateArchivedUploadedText,
      filterRegenerationSourcePages,
      currentEntrySourceBuilder,
      id,
      now,
      cleanText,
      sortSourcesByTrustPriority,
      buildRegenerationMaterialText,
      isUsableSourcePage,
      buildQaExtractionEvidence,
      qaService,
      normalizeWikiText,
      appendAuditEvent,
      buildRegenerationMaterial,
      modelAnalysisService,
      buildRegenerationDraftData,
      traceApprovalSectionState,
      maybeSupplementLowQualityFields,
      updateRegenerationMaterialSources,
      queueRegenerationDraft,
      maybeAutoApproveRegenerationDraft,
      persistRegenerationState,
      buildAndAuditRegenerationCompare,
      clonePlainObject
    }
  };
}

function createUnavailableSourceHydrationService() {
  return {
    mergeClientRegenerateSources(_state, _entry, clientSources = []) {
      if (Array.isArray(clientSources) && clientSources.length) {
        throw new Error("再生成来源补充能力未注入");
      }
    },
    async resolvePendingUploadedSources(sources = []) {
      if ((sources || []).some((source) => source?.pendingExtraction)) {
        throw new Error("再生成文件解析能力未注入");
      }
    },
    async hydrateManualUrlSources() {}
  };
}

module.exports = {
  createEntryWorkflowRegenerationContext
};
