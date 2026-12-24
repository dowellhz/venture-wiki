const {
  defaultEntryWorkflowDependencies,
  foundationDependencies,
  regenerationDependencies,
  resolveEntryWorkflowDependencies
} = require("./entry-workflow-dependencies.js");
const { createEntryWorkflowCommands } = require("./entry-workflow-command-assembler.js");
const { createEntryWorkflowInfrastructureContext } = require("./entry-workflow-infrastructure-context.js");
const { createEntryWorkflowActionContext } = require("./entry-workflow-action-context.js");
const { createEntryWorkflowApprovalContext } = require("./entry-workflow-approval-context.js");
const { createEntryWorkflowRegenerationContext } = require("./entry-workflow-regeneration-context.js");
const { mergeSupplementedRegenerationDraftData } = require("./entry-regeneration-draft-merge.js");

const {
  buildRegenerationMaterialText,
  hydrateArchivedUploadedText,
  selectUsableSourceText,
  sourceTrustRank,
  sortSourcesByTrustPriority,
  draftHasNoEvidence
} = foundationDependencies;
const { buildCurrentEntrySource } = regenerationDependencies;

function createEntryWorkflowService({
  readState,
  writeState,
  appendAuditEvent,
  modelAnalysisService,
  minParsedTextLength,
  id,
  now,
  cleanText,
  cleanPublicPageText = cleanText,
  isUsableSourcePage,
  normalizeWikiText,
  normalizeCompanyIntroText,
  normalizeType,
  ensureDetailedCompanyIntro,
  selectSectionsForAnalysis,
  syncCompanyIntroSection,
  syncCompanySectionsFromIntroData = null,
  normalizeSections,
  documentExtractionService = null,
  materialArchive = null,
  materialVectorIndexer = null,
  vectorStore = null,
  citationEvidenceService = null,
  qaService = null,
  crawlerService = null,
  postgresWikiStore = null,
  wikiRepositoryV2 = null,
  readClientState = null,
  enqueuePersistedJob = null,
  companyProfileRemediationConfig = null,
  companyProfileV2Config = { mode: "write" },
  eventBus = null,
  sourceProcessingService = null,
  getDraftPublicationFreshnessConfig = () => ({}),
  draftHasNoEvidence: customDraftHasNoEvidence,
  companyEvidenceService = null,
  reviewCompanyFunding = null,
  buildCanonicalCompanyIntro = null,
  companyQualityPolicy = null,
  evaluateProspectusPublication = null,
  prepareProspectusApprovalContent = async ({ companyIntro }) => companyIntro,
  runRadarDraftApproval = null,
  regenerationSourceHydrationService = null,
  allowLocalStateFallback = true,
  entryWorkflowDependencies = defaultEntryWorkflowDependencies
}) {
  const workflowDependencies = resolveEntryWorkflowDependencies(entryWorkflowDependencies);
  const options = {
    runRadarDraftApproval,
    regenerationSourceHydrationService,
    allowLocalStateFallback,
    readState,
    writeState,
    appendAuditEvent,
    modelAnalysisService,
    minParsedTextLength,
    id,
    now,
    cleanText,
    cleanPublicPageText,
    isUsableSourcePage,
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeType,
    ensureDetailedCompanyIntro,
    selectSectionsForAnalysis,
    syncCompanyIntroSection,
    syncCompanySectionsFromIntroData,
    normalizeSections,
    documentExtractionService,
    materialArchive,
    materialVectorIndexer,
    vectorStore,
    citationEvidenceService,
    qaService,
    crawlerService,
    postgresWikiStore,
    wikiRepositoryV2,
    readClientState,
    enqueuePersistedJob,
    companyProfileRemediationConfig,
    companyProfileV2Config,
    eventBus,
    sourceProcessingService,
    getDraftPublicationFreshnessConfig,
    draftHasNoEvidence: customDraftHasNoEvidence,
    companyEvidenceService,
    reviewCompanyFunding,
    buildCanonicalCompanyIntro,
    companyQualityPolicy,
    evaluateProspectusPublication,
    prepareProspectusApprovalContent
  };
  const infrastructure = createEntryWorkflowInfrastructureContext({
    workflowDependencies,
    options
  });
  const {
    approvalContentHelpers,
    regenerationCommandDeps
  } = createEntryWorkflowRegenerationContext({
    workflowDependencies,
    workflowRepository: infrastructure.workflowRepository,
    legacyActionStateAdapters: infrastructure.legacyActionStateAdapters,
    readWorkflowResponseState: infrastructure.capabilities.readWorkflowResponseState,
    canUseRegenerationRepository: infrastructure.capabilities.canUseRegenerationRepository,
    sourceHelpers: infrastructure.sourceHelpers,
    draftNormalizer: infrastructure.draftNormalizer,
    companyEvidenceService: infrastructure.companyEvidenceService,
    approveDraftInState: infrastructure.approveDraftInStateHandler.call,
    traceApprovalSectionState: workflowDependencies.traceApprovalSectionState,
    options
  });
  const actions = createEntryWorkflowActionContext({
    workflowDependencies,
    infrastructure,
    options
  });
  const {
    approvalCommandDeps,
    runPublicationEffects,
    refreshCommittedCompanyDirectoryClassification
  } = createEntryWorkflowApprovalContext({
    workflowDependencies,
    infrastructure,
    actions,
    approvalContentHelpers,
    options
  });
  const {
    approveDraft,
    approveDraftInState,
    regenerateEntryDraft
  } = createEntryWorkflowCommands({
    onApproveDraftInState: infrastructure.approveDraftInStateHandler.set,
    approvalCommandDeps,
    regenerationCommandDeps
  });

  return {
    approveDraft,
    approveDraftInState,
    refreshCommittedCompanyDirectoryClassification,
    runPublicationEffects,
    autoFixDraft: actions.autoFixDraft,
    regenerateEntryDraft,
    deleteEntry: actions.deleteEntry,
    removeEntrySourceRef: actions.removeEntrySourceRef,
    ignoreEntrySourceWarning: actions.ignoreEntrySourceWarning,
    rejectDraft: actions.rejectDraft
  };
}

module.exports = {
  createEntryWorkflowService,
  defaultEntryWorkflowDependencies,
  resolveEntryWorkflowDependencies,
  mergeSupplementedRegenerationDraftData,
  draftHasNoEvidence,
  buildRegenerationMaterialText,
  buildCurrentEntrySource,
  sortSourcesByTrustPriority,
  sourceTrustRank,
  hydrateArchivedUploadedText,
  selectUsableSourceText
};
