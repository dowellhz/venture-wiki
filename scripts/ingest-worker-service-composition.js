const { createWorkerMaintenanceJobs } = require("./ingest-worker-maintenance-jobs.js");
const { createIndexModelBudgetContextService } = require("../ingest/material/index-model-budget-context-service.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
const { createWikiLintRemediationRuntime } = require("./wiki-lint-remediation-runtime.js");
const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
const { createWikiLintAuditRoutingService } = require("../quality/wiki-lint-audit-routing-service.js");
const { createWikiLintFactAuditRuntime } = require("./wiki-lint-fact-audit-runtime.js");
const { createServerRadarModelBudgetRuntime } = require("../server/server-radar-model-budget-runtime.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { templates, INTAKE_RULES, investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  getCompanyProfileRemediationConfig, getCompanyProfileV2Config, getContentRelationConfig,
  getFinancingRadarDraftPublicationConfig, getOfficePackageLimits, getDocumentInputMaxBytes,
  getMaterialArchiveLimits, getModelConfig, getRuntimeEnvValue
} = require("../shared/runtime-config.js");
const { createMaterialVectorIndexer } = require("../ingest/material/material-vector-indexer.js");
const { createGithubRepositorySourceService } = require("../crawler/github-repository-source-service.js");
const { buildDeepSeekSystemPrompt } = require("../ai/wiki-analysis-prompt.js");
const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
const { createUsCompanyModelAnalysisCapabilities } = require("../us-company/public.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { createIndustryResearchService } = require("../report/industry-research-service.js");
const { createIndustryResearchSourceService } = require("../report/industry-research-source-service.js");
const { createIndustryResearchAuditService } = require("../report/industry-research-audit-service.js");
const { createIndustryResearchPlanService } = require("../report/industry-research-plan-service.js");
const { createIndustryResearchDraftReauditWorkerService } = require("../report/industry-research-draft-reaudit-worker-service.js");
const { createProspectusReportQualityPolicy, prepareProspectusApprovalContent } = require("../industry-prospectus/public.js");
const { createWorkerQaService } = require("../qa/worker-qa-service-factory.js");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const { createEmbeddingRagService } = require("../rag/embedding-rag-service.js");
const { createRagEvaluationService } = require("../rag/rag-evaluation-service.js");
const { createObservabilityService } = require("../shared/observability-service.js");
const { createEntityExtractionService } = require("../ai/entity-extraction-service.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");
const { createCompanyEntryAutoRemediationService } = require("../entry/company-entry-auto-remediation-service.js");
const { createCompanyEntryRemediationStateService } = require("../company/company-entry-remediation-state-service.js");
const {
  buildCanonicalCompanyIntro, createCompanyDraftQualityPolicy, createCompanyModelAnalysisCapabilities,
  createResearchAgentService, syncCompanySectionsFromIntroData
} = require("../company/public.js");
const {
  createCompanyProfileLineageRepairService
} = require("../company/company-profile-lineage-repair-service.js");
const { createCompanyProfileRemediationJobService } = require("../company/company-profile-remediation-job.js");
const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");
const {
  persistCompanyDirectoryAiClassification
} = require("../company/company-directory-ai-classification-batch-service.js");
const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");
const { createDocumentExtractionService } = require("../ingest/material/document-extraction-service.js");
const { createEntryRegenerationSourceHydrationService } = require("../ingest/public.js");
const { createIngestService, analyzeMaterialLocally, normalizeAnalysisResult, normalizeType, selectSectionsForAnalysis, syncCompanyIntroSection, normalizeCompanyTaxonomy } = require("../ingest/ingest-service.js");
const { createIngestStateRepository } = require("../ingest/ingest-state-repository.js");
const { createEntryVersionApiService } = require("../entry/entry-version-api-service.js");
const { createPersonCeoEnrichmentService } = require("../person/ceo/person-ceo-enrichment-service.js");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");
const { buildPersonCeoEnrichmentJobs } = require("../person/ceo/person-ceo-enrichment-queue.js");
const { createCompanyCeoRecoveryJobService } = require("../company/company-ceo-recovery-job.js");
const { createPostgresPersonCeoEnrichmentStateAdapter } = require("../storage/postgres/person/postgres-person-ceo-enrichment-state-adapter.js");
const { createPersonFactAiCleanerService } = require("../person/services/person-fact-ai-cleaner-service.js");
const { createEntrySearchIndexWorkerRuntime } = require("./entry-search-index-worker-runtime.js");
const { createWikiLintRelationRuntime } = require("./wiki-lint-relation-runtime.js");
const { createIngestWorkerApplicationModules } = require("./ingest-worker-application-modules.js");
const {
  createWorkerLintStateAccess,
  createWorkerQaStateReader
} = require("./ingest-worker-runtime-access.js");
const {
  isUsableSourcePage,
  normalizeCitations
} = require("./ingest-worker-runtime-utils.js");

const MIN_PARSED_TEXT_LENGTH = 20;

async function createWorkerServices(deps) {
  const { appendAuditEvent, crawlerRuntime, id, materialArchive, now, postgresWikiStore, readClientState, readState, rerankerService, structuredJsonModelService, vectorStore, wikiRepositoryV2, wikiTextNormalizer, writeState, enqueuePersistedJob, contentRelationRepository } = deps;
  const { cleanText, ensureDetailedCompanyIntro, normalizeCompanyIntroText, normalizeSections, normalizeWikiText } = wikiTextNormalizer;
  const ingestHelperDeps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer: wikiTextNormalizer };
  const entityExtractionService = createEntityExtractionService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent });
  const ragEvaluationService = createRagEvaluationService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent });
  const observabilityService = createObservabilityService({ appendAuditEvent });
  const citationEvidenceService = createCitationEvidenceService();
  const sourceProcessingService = createSourceProcessingService({ repository: postgresWikiStore, id, now });
  const wikiLintAiReviewService = createWikiLintAiReviewService({ getModelConfig, appendAuditEvent, signalWithTimeout: deps.lifecycle?.signalWithTimeout });
  const embeddingRagService = createEmbeddingRagService({ readRuntimeEnv: getRuntimeEnvValue, templates, intakeRules: INTAKE_RULES, normalizeWikiText, cleanPublicPageText, vectorStore, rerankerService, appendAuditEvent });
  const materialVectorIndexer = createMaterialVectorIndexer({ readRuntimeEnv: getRuntimeEnvValue, archiveLimits: getMaterialArchiveLimits(), vectorStore, embeddingService: embeddingRagService, intakeRules: INTAKE_RULES, normalizeWikiText, cleanPublicPageText, appendAuditEvent });
  const {
    entrySearchIndexCompletionService,
    entrySearchIndexService
  } = createEntrySearchIndexWorkerRuntime({
    readRuntimeEnv: getRuntimeEnvValue,
    appendAuditEvent,
    contentRelationConfig: getContentRelationConfig(),
    embeddingService: embeddingRagService,
    getModelConfig,
    now,
    postgresWikiStore,
    contentRelationRepository,
    signalWithTimeout: deps.lifecycle?.signalWithTimeout,
    vectorStore
  });
  const modelAnalysisService = createModelAnalysisService({
    readRuntimeEnv: getRuntimeEnvValue,
    createCompanyModelAnalysisCapabilities,
    createUsCompanyModelAnalysisCapabilities,
    getModelConfig,
    appendAuditEvent,
    buildSystemPrompt: (material = {}) => buildDeepSeekSystemPrompt({ intakeRules: INTAKE_RULES, investmentFieldTaxonomy: normalizeCompanyTaxonomy(material.companyTaxonomy).length ? normalizeCompanyTaxonomy(material.companyTaxonomy) : investmentFieldTaxonomy }),
    buildModelInput: (material, context) => embeddingRagService.buildModelInput(material, context),
    analyzeLocally: (material) => analyzeMaterialLocally(material, ingestHelperDeps),
    normalizeResult: (result) => normalizeAnalysisResult(result, ingestHelperDeps),
    normalizeType: (type) => normalizeType(type, templates),
    isAbortError: deps.lifecycle?.isAbortError,
    signalWithTimeout: deps.lifecycle?.signalWithTimeout
  });
  const documentExtractionService = createDocumentExtractionService({
    readRuntimeEnv: getRuntimeEnvValue,
    officePackageLimits: getOfficePackageLimits(),
    maxInputBytes: getDocumentInputMaxBytes()
  });
  const qaService = createWorkerQaService({
    readRuntimeEnv: getRuntimeEnvValue,
    readQaState: createWorkerQaStateReader({ postgresWikiStore, readState }), getModelConfig, appendAuditEvent, normalizeCitations, embeddingService: embeddingRagService, vectorStore, rerankerService, ragEvaluationService, observabilityService,
    repository: postgresWikiStore, enqueuePersistedJob, id, now
  });
  const {
    applicationModuleCatalog,
    qaContractService,
    resolveEntityBeforeCreate
  } = await createIngestWorkerApplicationModules({
    qaEngine: qaService,
    identityRepository: postgresWikiStore
  });
  let wikiLintService = null;
  const lintStateAccess = createWorkerLintStateAccess({ postgresWikiStore });
  const entryVersionApiService = createEntryVersionApiService({ appendAuditEvent, postgresWikiStore, readClientState });
  const companyProfileRemediationConfig = getCompanyProfileRemediationConfig();
  const companyProfileV2Config = getCompanyProfileV2Config();
  const effectiveRemediationConfig = {
    ...companyProfileRemediationConfig,
    enabled: companyProfileRemediationConfig.enabled && companyProfileV2Config.mode === "write"
  };
  const entryWorkflowService = createEntryWorkflowService({
    regenerationSourceHydrationService: createEntryRegenerationSourceHydrationService,
    readState,
    writeState: postgresWikiStore.isEnabled?.() ? null : writeState,
    allowLocalStateFallback: !postgresWikiStore.isEnabled?.(),
    appendAuditEvent, modelAnalysisService, minParsedTextLength: MIN_PARSED_TEXT_LENGTH, id, now, cleanText, cleanPublicPageText,
    isUsableSourcePage: (page) => isUsableSourcePage(page, MIN_PARSED_TEXT_LENGTH), normalizeWikiText, normalizeCompanyIntroText, normalizeType: (type, options) => normalizeType(type, options || templates), ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: (type, analysis, input) => selectSectionsForAnalysis(type, analysis, input, ingestHelperDeps),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, wikiTextNormalizer),
    syncCompanySectionsFromIntroData,
    buildCanonicalCompanyIntro,
    companyQualityPolicy: createCompanyDraftQualityPolicy(),
    prepareProspectusApprovalContent,
    normalizeSections, documentExtractionService, materialArchive, materialVectorIndexer, vectorStore, citationEvidenceService, qaService: qaContractService, crawlerService: crawlerRuntime.crawlerService, postgresWikiStore, wikiRepositoryV2, readClientState, enqueuePersistedJob, companyProfileRemediationConfig: effectiveRemediationConfig, companyProfileV2Config, sourceProcessingService,
    resolveEntityBeforeCreate,
    getDraftPublicationFreshnessConfig: () => ({
      financingRadarPublicationMaxAgeDays: getFinancingRadarDraftPublicationConfig().maxAgeDays
    })
  });
  const remediationStateService = createCompanyEntryRemediationStateService({
    readEntry: (entryId) => postgresWikiStore.readEntryById(entryId),
    updateAutoRemediationState: postgresWikiStore.updateCompanyAutoRemediationState
      ? (entryId, value, options) => postgresWikiStore.updateCompanyAutoRemediationState(entryId, value, options)
      : null,
    now
  });
  const companyProfileRemediationService = createCompanyEntryAutoRemediationService({
    entryWorkflowService,
    deferEntryRemediation: remediationStateService.deferEntryRemediation,
    completeEntryRemediation: remediationStateService.completeEntryRemediation,
    companyProfileLineageRepairService: createCompanyProfileLineageRepairService({
      readEntry: (entryId) => postgresWikiStore.readEntryById(entryId),
      updateCompanyProfileLineage: (entryId, patch, options) => (
        postgresWikiStore.updateCompanyProfileLineage(entryId, patch, options)
      ),
      appendAuditEvent,
      now
    }),
    readEntry: (entryId) => postgresWikiStore.readEntryById(entryId),
    recordEntryVersion: (entryId, context) => entryVersionApiService.recordEntryVersionFromState(entryId, context),
    appendAuditEvent,
    maxAttempts: effectiveRemediationConfig.maxAttempts
  });
  const companyProfileRemediationJobService = createCompanyProfileRemediationJobService({
    enqueuePersistedJob,
    appendAuditEvent,
    exhaustEntryRemediation: remediationStateService.exhaustEntryRemediation,
    readEntry: (entryId) => postgresWikiStore.readEntryById(entryId),
    enabled: effectiveRemediationConfig.enabled,
    maxDeferredCycles: effectiveRemediationConfig.maxDeferredCycles,
    now
  });
  const radarBudgetRuntime = createServerRadarModelBudgetRuntime(postgresWikiStore);
  const wikiLintFactAuditJobService = createWikiLintFactAuditRuntime({
    store: postgresWikiStore, budgetRuntime: radarBudgetRuntime, aiReviewService: wikiLintAiReviewService,
    now: () => Date.parse(now())
  });
  const wikiLintRemediationJobService = createWikiLintRemediationRuntime({ store: postgresWikiStore,
    budgetRuntime: radarBudgetRuntime, getResearchRuntime: crawlerRuntime.getRemediationResearchRuntime,
    patchGeneratorService: createWikiLintPatchGeneratorService({ getModelConfig, appendAuditEvent, signalWithTimeout: deps.lifecycle?.signalWithTimeout }),
    citationEvidenceService, appendAuditEvent, now: () => Date.parse(now()) });
  const companyDirectoryClassificationJobService = createCompanyDirectoryClassificationJobService({
    enqueueClassificationJob: postgresWikiStore.enqueueClassificationJob,
    enqueueOwnedRetry: (execution, options) => postgresWikiStore.enqueueClassificationRetry(execution, options),
    prepareBudget: radarBudgetRuntime.prepareClassification,
    enqueuePersistedJob,
    readEntry: (entryId) => postgresWikiStore.readEntryById(entryId),
    readTaxonomy: () => postgresWikiStore.readCompanyDirectoryTaxonomy(),
    classifyCompanyDirectory: (entry, taxonomy, context) => (
      modelAnalysisService.classifyCompanyDirectory(entry, taxonomy, context)
    ),
    persistClassification: (payload) => persistCompanyDirectoryAiClassification({
      store: postgresWikiStore,
      ...payload
    }),
    appendAuditEvent,
    now
  });
  const companyCeoRecoveryJobService = createCompanyCeoRecoveryJobService({
    enqueuePersistedJob,
    prepareBudget: radarBudgetRuntime.prepareCeoRecovery,
    readRecoveryState: payload => postgresWikiStore.readCompanyCeoRecoveryState(payload),
    readRecoveryPersons: payload => postgresWikiStore.readCompanyCeoRecoveryPersons(payload),
    extractCompanyCeoNames: (company, context) => modelAnalysisService.extractCompanyCeoNames(company, context),
    ceoIngestService: createPersonCeoIngestService({ now, id }),
    commitRecovery: payload => postgresWikiStore.commitCompanyCeoRecovery(payload),
    buildCeoEnrichmentJobs: buildPersonCeoEnrichmentJobs,
    appendAuditEvent,
    now
  });
  const relationLintRuntime = createWikiLintRelationRuntime({
    postgresWikiStore,
    repository: contentRelationRepository,
    now
  });
  wikiLintService = createWikiLintService({ remediationService: createWikiLintRemediationRoutingService({ store: postgresWikiStore }), readState: postgresWikiStore.isEnabled?.() ? null : readState, writeState: postgresWikiStore.isEnabled?.() ? null : writeState, ...lintStateAccess, readLintConfig: deps.lintState.read, writeLintConfig: deps.lintState.write, appendAuditEvent, cleanPublicPageText, citationEvidenceService, aiReviewService: createWikiLintAuditRoutingService({ store: postgresWikiStore, directReview: wikiLintAiReviewService }), ...relationLintRuntime, normalizer: wikiTextNormalizer, buildCanonicalCompanyIntro, syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, wikiTextNormalizer), id, minParsedTextLength: MIN_PARSED_TEXT_LENGTH });
  const researchAgentService = createResearchAgentService({ getRuntimeValue: getRuntimeEnvValue, crawlerService: crawlerRuntime.crawlerService, resolveCrawlerServiceForMaterial: crawlerRuntime.resolveCrawlerServiceForMaterial, getModelConfig, appendAuditEvent, templates, noEvidenceText: INTAKE_RULES.noEvidenceText, normalizeWikiText, signalWithTimeout: deps.lifecycle?.signalWithTimeout, isAbortError: deps.lifecycle?.isAbortError });
  const openDeepResearchClient = createOpenDeepResearchClient({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout: deps.lifecycle?.signalWithTimeout,
    isAbortError: deps.lifecycle?.isAbortError
  });
  const githubRepositorySourceService = createGithubRepositorySourceService({
    fetchImpl: globalThis.fetch,
    authorizationToken: getRuntimeEnvValue("GITHUB_TOKEN") || getRuntimeEnvValue("GH_TOKEN") || "",
    now
  });
  const industryResearchAuditService = createIndustryResearchAuditService({
    structuredJsonModelService,
    appendAuditEvent
  });
  const industryResearchPlanService = createIndustryResearchPlanService({
    structuredJsonModelService,
    appendAuditEvent,
    now
  });
  const industryResearchSourceService = createIndustryResearchSourceService({
    crawlerService: crawlerRuntime.crawlerService,
    githubRepositorySourceService,
    researchAuditService: industryResearchAuditService,
    appendAuditEvent,
    now
  });
  const industryResearchService = createIndustryResearchService({
    openDeepResearchClient,
    researchPlanService: industryResearchPlanService,
    researchSourceService: industryResearchSourceService,
    prospectusQualityPolicy: createProspectusReportQualityPolicy(),
    fetchImpl: globalThis.fetch,
    appendAuditEvent,
    normalizeWikiText,
    now
  });
  const industryResearchDraftReauditService = createIndustryResearchDraftReauditWorkerService(
    deps,
    { openDeepResearchClient, industryResearchSourceService, entryWorkflowService, entryVersionApiService }
  );
  const ingestStateRepository = createIngestStateRepository({
    wikiRepositoryV2,
    readResponseState: readClientState
  });
  const ingestService = createIngestService({
    ingestStateRepository, appendAuditEvent, crawlerService: crawlerRuntime.crawlerService, researchAgentService, industryResearchService, modelAnalysisService, documentExtractionService, entityExtractionService, materialArchive, materialVectorIndexer, companyQualityPolicy: createCompanyDraftQualityPolicy(), templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, minParsedTextLength: MIN_PARSED_TEXT_LENGTH, cleanPublicPageText, throwIfAborted: deps.lifecycle?.throwIfAborted, id, now, normalizer: wikiTextNormalizer, resolveCrawlerServiceForMaterial: crawlerRuntime.resolveCrawlerServiceForMaterial, enqueuePersistedJob,
    modelBudgetContextService: createServerRadarModelBudgetRuntime(postgresWikiStore),
    autoApproveDraft: ({ state, ...payload }, approvalOptions = {}) => (
      entryWorkflowService.approveDraftInState(state, payload, {
        ...approvalOptions,
        persist: false
      })
    ),
    refreshCommittedCompanyDirectoryClassification:
      entryWorkflowService.refreshCommittedCompanyDirectoryClassification,
    autoLintState: ({ state, actor, autoApply }) => wikiLintService.runLintInState(state, { actor, autoApply }, { persist: false })
  });
  const personFactCleaner = createPersonFactAiCleanerService({ readRuntimeEnv: getRuntimeEnvValue, getModelConfig, appendAuditEvent, id, now });
  const personCeoEnrichmentStateAdapter = createPostgresPersonCeoEnrichmentStateAdapter({ wikiRepositoryV2, now });
  const personCeoEnrichmentService = createPersonCeoEnrichmentService({ crawlerService: crawlerRuntime.crawlerService, personFactCleaner, getModelConfig, getSearchRuntimeRevision: crawlerRuntime.getPersonSearchRuntimeRevision, appendAuditEvent, recordEntryVersionFromState: (entryId, context = {}) => entryVersionApiService.recordEntryVersionFromState(entryId, context), personCeoEnrichmentStateAdapter, id, now, minParsedTextLength: MIN_PARSED_TEXT_LENGTH });
  return {
    ...createWorkerMaintenanceJobs({
      crawlerService: crawlerRuntime.crawlerService,
      webPageCorpusStore: crawlerRuntime.webPageCorpusStore,
      entryWorkflowService, postgresWikiStore, appendAuditEvent, now
    }),
    applicationModuleCatalog,
    crawlerService: crawlerRuntime.crawlerService,
    webPageCorpusStore: crawlerRuntime.webPageCorpusStore,
    documentExtractionService,
    embeddingService: embeddingRagService,
    companyDirectoryClassificationJobService,
    companyCeoRecoveryJobService,
    wikiLintFactAuditJobService,
    wikiLintRemediationJobService,
    companyProfileRemediationJobService,
    companyProfileRemediationService,
    entrySearchIndexCompletionService,
    entrySearchIndexService,
    entryVersionApiService,
    entryWorkflowService,
    ingestService,
    industryResearchDraftReauditService,
    materialVectorIndexer,
    indexModelBudgetContextService: createIndexModelBudgetContextService({ repository: postgresWikiStore, createBudgetService: createModelCallBudgetService }),
    radarModelBudgetContextService: createServerRadarModelBudgetRuntime(postgresWikiStore),
    enqueuePersistedJob,
    openDeepResearchClient,
    personCeoEnrichmentService,
    qaService: qaContractService,
    wikiLintService
  };
}

module.exports = {
  createWorkerServices,
  MIN_PARSED_TEXT_LENGTH
};
