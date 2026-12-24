const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
const { createWikiLintAuditRoutingService } = require("../quality/wiki-lint-audit-routing-service.js");
const { templates, INTAKE_RULES, investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { createServerRadarModelBudgetRuntime } = require("./server-radar-model-budget-runtime.js");
const {
  getCompanyProfileRemediationConfig,
  getCompanyProfileV2Config,
  getFinancingRadarDraftPublicationConfig,
  getOfficePackageLimits, getDocumentInputMaxBytes,
  getMaterialArchiveLimits, getModelConfig, getRuntimeEnvValue, getWebSearchConfig
} = require("../shared/runtime-config.js");
const { buildDeepSeekSystemPrompt } = require("../ai/wiki-analysis-prompt.js");
const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
const { createQaService } = require("../qa/qa-service.js");
const { createEntryWorkflowService, defaultEntryWorkflowDependencies } = require("../entry/entry-workflow-service.js");
const { createModelConnectionService } = require("../ai/model-connection-service.js");
const { createChromiumSearchAdminClient } = require("../browser-search/chromium-search-admin-client.js");
const { createDocumentExtractionService } = require("../ingest/material/document-extraction-service.js");
const { createEntryRegenerationSourceHydrationService } = require("../ingest/public.js");
const {
  evaluateProspectusPublication,
  prepareProspectusApprovalContent
} = require("../industry-prospectus/public.js");
const { createUsCompanyModelAnalysisCapabilities } = require("../us-company/public.js");
const { createEmbeddingRagService } = require("../rag/embedding-rag-service.js");
const { createMaterialVectorIndexer } = require("../ingest/material/material-vector-indexer.js");
const { createEntityExtractionService } = require("../ai/entity-extraction-service.js");
const { createRagEvaluationService } = require("../rag/rag-evaluation-service.js");
const { createObservabilityService } = require("../shared/observability-service.js");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");
const { createKnowledgeGapService } = require("../qa/knowledge-gap-service.js");
const { createCompanyEvidenceService } = require("../company/evidence/company-evidence-service.js");
const {
  buildCanonicalCompanyIntro,
  createCompanyDraftQualityPolicy,
  createCompanyModelAnalysisCapabilities,
  syncCompanySectionsFromIntroData
} = require("../company/public.js");
const {
  createFundingParticipantReviewAiService
} = require("../shared-company/funding/funding-participant-review-ai-service.js");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const { createIngestStateRepository } = require("../ingest/ingest-state-repository.js");
const { createLocalIngestStateAdapter } = require("../storage/local/ingest-state-adapter.js");
const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
const { createWikiLintResearchService } = require("../quality/wiki-lint-research-service.js");
const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
const { createWikiLintRemediationService } = require("../quality/wiki-lint-remediation-service.js");
const { createWikiLintRemediationTargetApplyService } = require("../quality/wiki-lint-remediation-target-apply-service.js");
const {
  createIngestService,
  analyzeMaterialLocally,
  normalizeAnalysisResult,
  normalizeType,
  selectSectionsForAnalysis,
  syncCompanyIntroSection,
  normalizeCompanyTaxonomy
} = require("../ingest/ingest-service.js");

function registerApplicationServices(container, deps = {}) {
  const {
    runtimeRefs,
    stateAccess,
    runtimeConfig,
    textRuntime,
    appendAuditEvent,
    materialArchive,
    id,
    now,
    lifecycle
  } = deps;
  const ingestHelperDeps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer: textRuntime.wikiTextNormalizer };
  const sourceProcessingService = createSourceProcessingService({ repository: runtimeRefs.postgresWikiStore, id, now });
  const companyProfileV2Config = getCompanyProfileV2Config();
  const companyProfileRemediationConfig = getCompanyProfileRemediationConfig();
  const effectiveCompanyProfileRemediationConfig = {
    ...companyProfileRemediationConfig,
    enabled: companyProfileRemediationConfig.enabled && companyProfileV2Config.mode === "write"
  };
  const fundingParticipantReviewAiService = createFundingParticipantReviewAiService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout: lifecycle.signalWithTimeout,
    isAbortError: lifecycle.isAbortError
  });

  container
    .register("entityExtractionService", () => createEntityExtractionService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent }))
    .register("ragEvaluationService", () => createRagEvaluationService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent }))
    .register("observabilityService", () => createObservabilityService({ appendAuditEvent }))
    .register("citationEvidenceService", () => createCitationEvidenceService())
    .register("companyEvidenceService", () => createCompanyEvidenceService())
    .register("embeddingRagService", ({ vectorStore, rerankerService }) => createEmbeddingRagService({
      readRuntimeEnv: getRuntimeEnvValue,
      templates,
      intakeRules: INTAKE_RULES,
      normalizeWikiText: textRuntime.normalizeWikiText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      vectorStore,
      rerankerService,
      appendAuditEvent
    }), ["vectorStore", "rerankerService"])
    .register("materialVectorIndexer", ({ vectorStore, embeddingRagService }) => createMaterialVectorIndexer({
      readRuntimeEnv: getRuntimeEnvValue, archiveLimits: getMaterialArchiveLimits(),
      vectorStore,
      embeddingService: embeddingRagService,
      intakeRules: INTAKE_RULES,
      normalizeWikiText: textRuntime.normalizeWikiText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      appendAuditEvent
    }), ["vectorStore", "embeddingRagService"])
    .register("modelAnalysisService", ({ embeddingRagService }) => createModelAnalysisService({
      readRuntimeEnv: getRuntimeEnvValue,
      createCompanyModelAnalysisCapabilities,
      createUsCompanyModelAnalysisCapabilities,
      getModelConfig,
      appendAuditEvent,
      buildSystemPrompt: (material = {}) => buildDeepSeekSystemPrompt({
        intakeRules: INTAKE_RULES,
        investmentFieldTaxonomy: normalizeCompanyTaxonomy(material.companyTaxonomy).length
          ? normalizeCompanyTaxonomy(material.companyTaxonomy)
          : investmentFieldTaxonomy
      }),
      buildModelInput: (material, context) => embeddingRagService.buildModelInput(material, context),
      analyzeLocally: (material) => analyzeMaterialLocally(material, ingestHelperDeps),
      normalizeResult: (result) => normalizeAnalysisResult(result, ingestHelperDeps),
      normalizeType: (type) => normalizeType(type, templates),
      isAbortError: lifecycle.isAbortError,
      signalWithTimeout: lifecycle.signalWithTimeout
    }), ["embeddingRagService"])
    .register("documentExtractionService", () => createDocumentExtractionService({
      readRuntimeEnv: getRuntimeEnvValue,
      officePackageLimits: getOfficePackageLimits(),
      maxInputBytes: getDocumentInputMaxBytes()
    }))
    .register("ingestService", (services) => createIngestService({
      modelBudgetContextService: createServerRadarModelBudgetRuntime(runtimeRefs.postgresWikiStore),
      ingestStateRepository: stateAccess.isPostgresStorageEnabled()
        ? createIngestStateRepository({
            wikiRepositoryV2: services.wikiRepositoryV2,
            readResponseState: stateAccess.readClientState
          })
        : createLocalIngestStateAdapter({
            readState: stateAccess.readState,
            readClientState: stateAccess.readClientState,
            writeState: stateAccess.writeState,
            appendAuditEvent
          }),
      appendAuditEvent,
      crawlerService: services.crawlerService,
      resolveCrawlerServiceForMaterial: runtimeConfig.resolveCrawlerServiceForMaterial,
      researchAgentService: services.researchAgentService,
      industryResearchService: services.industryResearchService,
      modelAnalysisService: services.modelAnalysisService,
      documentExtractionService: services.documentExtractionService,
      entityExtractionService: services.entityExtractionService,
      materialArchive,
      materialVectorIndexer: services.materialVectorIndexer,
      companyQualityPolicy: createCompanyDraftQualityPolicy(),
      templates,
      intakeRules: INTAKE_RULES,
      investmentFieldTaxonomy,
      minParsedTextLength: textRuntime.minParsedTextLength,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      throwIfAborted: lifecycle.throwIfAborted,
      id,
      now,
      normalizer: textRuntime.wikiTextNormalizer,
      enqueuePersistedJob: lifecycle.enqueuePersistedJob,
      eventBus: services.eventBus,
      autoApproveDraft: ({ state, ...payload }, approvalOptions = {}) => (
        runtimeRefs.entryWorkflowService.approveDraftInState(state, payload, {
          ...approvalOptions,
          persist: false
        })
      ),
      refreshCommittedCompanyDirectoryClassification: stateAccess.isPostgresStorageEnabled()
        ? (payload) => runtimeRefs.entryWorkflowService.refreshCommittedCompanyDirectoryClassification(payload)
        : null,
      autoLintState: ({ state, actor, autoApply }) => runtimeRefs.wikiLintService.runLintInState(state, { actor, autoApply }, { persist: false })
    }), ["crawlerService", "researchAgentService", "industryResearchService", "modelAnalysisService", "documentExtractionService", "entityExtractionService", "materialVectorIndexer", "wikiRepositoryV2", "eventBus"])
    .register("qaService", (services) => createQaService({
      readRuntimeEnv: getRuntimeEnvValue,
      readQaState: stateAccess.readQaState,
      getModelConfig,
      appendAuditEvent,
      normalizeCitations: deps.normalizeCitations,
      embeddingService: services.embeddingRagService,
      vectorStore: services.vectorStore,
      rerankerService: services.rerankerService,
      ragEvaluationService: services.ragEvaluationService,
      observabilityService: services.observabilityService,
      knowledgeGapService: createKnowledgeGapService({
        repository: stateAccess.isPostgresStorageEnabled() ? runtimeRefs.postgresWikiStore : null,
        appendAuditEvent,
        enqueuePersistedJob: lifecycle.enqueuePersistedJob,
        id,
        now
      })
    }), ["embeddingRagService", "vectorStore", "rerankerService", "ragEvaluationService", "observabilityService"])
    .register("modelConnectionService", () => createModelConnectionService({ readRuntimeEnv: getRuntimeEnvValue, getModelConfig, getWebSearchConfig, appendAuditEvent }))
    .register("chromiumSearchAdminClient", () => createChromiumSearchAdminClient({ getConfig: require("../shared/runtime-config.js").getEffectiveChromiumSearchConfig }))
    .register("entryWorkflowService", (services) => createEntryWorkflowService({
      runRadarDraftApproval: createServerRadarModelBudgetRuntime(runtimeRefs.postgresWikiStore).runDraftApproval,
      regenerationSourceHydrationService: createEntryRegenerationSourceHydrationService,
      readState: stateAccess.readState,
      writeState: stateAccess.isPostgresStorageEnabled() ? null : stateAccess.writeState,
      allowLocalStateFallback: !stateAccess.isPostgresStorageEnabled(),
      appendAuditEvent,
      modelAnalysisService: services.modelAnalysisService,
      minParsedTextLength: textRuntime.minParsedTextLength,
      id,
      now,
      cleanText: textRuntime.cleanText,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      isUsableSourcePage: (page) => deps.isUsableSourcePage(page, textRuntime.minParsedTextLength),
      normalizeWikiText: textRuntime.normalizeWikiText,
      normalizeCompanyIntroText: textRuntime.normalizeCompanyIntroText,
      normalizeType: (type) => normalizeType(type, templates),
      ensureDetailedCompanyIntro: textRuntime.ensureDetailedCompanyIntro,
      selectSectionsForAnalysis: (type, analysis, input) => selectSectionsForAnalysis(type, analysis, input, ingestHelperDeps),
      syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, textRuntime.wikiTextNormalizer),
      syncCompanySectionsFromIntroData,
      normalizeSections: textRuntime.normalizeSections,
      documentExtractionService: services.documentExtractionService,
      materialArchive,
      materialVectorIndexer: services.materialVectorIndexer,
      vectorStore: services.vectorStore,
      citationEvidenceService: services.citationEvidenceService,
      companyEvidenceService: services.companyEvidenceService,
      buildCanonicalCompanyIntro,
      companyQualityPolicy: createCompanyDraftQualityPolicy(),
      reviewCompanyFunding: fundingParticipantReviewAiService.reviewCompanyFunding,
      evaluateProspectusPublication,
      prepareProspectusApprovalContent,
      qaService: services.qaService,
      crawlerService: services.crawlerService,
      postgresWikiStore: runtimeRefs.postgresWikiStore,
      wikiRepositoryV2: services.wikiRepositoryV2,
      readClientState: stateAccess.readClientState,
      enqueuePersistedJob: lifecycle.enqueuePersistedJob,
      companyProfileRemediationConfig: effectiveCompanyProfileRemediationConfig,
      companyProfileV2Config,
      eventBus: services.eventBus,
      sourceProcessingService,
      getDraftPublicationFreshnessConfig: () => ({
        financingRadarPublicationMaxAgeDays: getFinancingRadarDraftPublicationConfig().maxAgeDays
      }),
      entryWorkflowDependencies: defaultEntryWorkflowDependencies
    }), ["modelAnalysisService", "documentExtractionService", "materialVectorIndexer", "vectorStore", "citationEvidenceService", "companyEvidenceService", "qaService", "crawlerService", "wikiRepositoryV2", "eventBus"])
    .register("batchIngestQueue", ({ ingestService, vectorStore, wikiRepositoryV2 }) => require("./batch-ingest-bootstrap.js").buildBatchIngestQueueForServer({
      batchIngestQueueStore: runtimeRefs.postgresRuntimeStorage?.batchIngestQueueStore,
      postgresWikiStore: runtimeRefs.postgresWikiStore, wikiRepositoryV2, ingestService, vectorStore, appendAuditEvent, id, now, getRuntimeEnvValue
    }), ["ingestService", "vectorStore", "wikiRepositoryV2"])
    .register("wikiLintService", ({ citationEvidenceService, crawlerService, contentRelationService }) => createWikiLintService({
      readState: stateAccess.isPostgresStorageEnabled() ? null : stateAccess.readState,
      writeState: stateAccess.isPostgresStorageEnabled() ? null : stateAccess.writeState,
      readLintScanState: stateAccess.readLintScanState,
      readLintApplyState: stateAccess.readLintApplyState,
      readLintApplyTarget: stateAccess.readLintApplyTarget,
      writeLintApplyTarget: stateAccess.writeLintApplyTarget,
      readLintConfig: stateAccess.readLintConfigState,
      writeLintConfig: stateAccess.writeLintConfigState,
      writeLintState: stateAccess.writeLintState,
      commitFactAuditFindingReview: runtimeRefs.postgresWikiStore?.commitFactAuditFindingReview,
      commitLintRepairTargets: stateAccess.commitLintRepairTargets,
      requireTargetedRunPersistence: stateAccess.isPostgresStorageEnabled(),
      appendAuditEvent,
      cleanPublicPageText: textRuntime.cleanPublicPageText,
      citationEvidenceService,
      aiReviewService: createWikiLintAuditRoutingService({ store: runtimeRefs.postgresWikiStore, directReview: createWikiLintAiReviewService({ getModelConfig, appendAuditEvent, signalWithTimeout: lifecycle.signalWithTimeout }) }),
      remediationService: createWikiLintRemediationRoutingService({ store: runtimeRefs.postgresWikiStore, directService: createWikiLintRemediationService({ readLintApplyTarget: stateAccess.readLintApplyTarget, researchService: createWikiLintResearchService({ crawlerService, appendAuditEvent }), patchGeneratorService: createWikiLintPatchGeneratorService({ getModelConfig, appendAuditEvent, signalWithTimeout: lifecycle.signalWithTimeout }), applyPatch: createWikiLintRemediationTargetApplyService({ readLintApplyTarget: stateAccess.readLintApplyTarget, writeLintApplyTarget: stateAccess.writeLintApplyTarget, now }), appendAuditEvent, id }) }),
      relationSnapshotService: contentRelationService,
      relationCommandService: contentRelationService,
      normalizer: textRuntime.wikiTextNormalizer,
      buildCanonicalCompanyIntro,
      syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, textRuntime.wikiTextNormalizer),
      id,
      minParsedTextLength: textRuntime.minParsedTextLength
    }), ["citationEvidenceService", "crawlerService", "contentRelationService"]);

  runtimeRefs.ingestService = container.get("ingestService");
  runtimeRefs.entryWorkflowService = container.get("entryWorkflowService");
  runtimeRefs.wikiLintService = container.get("wikiLintService");
}

module.exports = {
  registerApplicationServices
};
