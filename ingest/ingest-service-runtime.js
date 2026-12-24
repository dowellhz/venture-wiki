const { Result } = require("../shared/result.js");
const { createWikiRepository } = require("../repositories/wiki-repository.js");
const { createArchiveIndexStep } = require("../ingest-pipeline/archive-index-step.js");
const { createPublicEnrichmentStep } = require("../ingest-pipeline/public-enrichment-step.js");
const { createAnalyzeDraftStep } = require("../ingest-pipeline/analyze-draft-step.js");
const { buildSourceRecord, buildDraftRecord, buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
const { enqueueMaterialVectorIndexJob } = require("./material/material-vector-index-job.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const { createCompanyEvidenceService } = require("../company/public.js");
const { createCompanyResearchPlanService } = require("../company/public.js");
const { getCompanyTaxonomyFromState } = require("../company/public.js");
const { timeOperation } = require("../shared/timing-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { DEFAULT_COMPANY_GENERATION_BUDGET_MS } = require("../shared/operation-time-budget.js");
const { normalizeType, inferType, inferTitle } = require("./entry-inference.js");
const { selectSectionsForAnalysis } = require("./local-analyzer.js");
const { createIngestDraftApprovalService } = require("./ingest-draft-approval-service.js");
const {
  createIngestCompanyMaterialService,
  reportCompanyResearchGroupProgress
} = require("./ingest-company-material-service.js");
const { createIngestFinancingSupplementService } = require("./ingest-financing-supplement-service.js");
const { createIngestMarkdownEntryService } = require("./ingest-markdown-entry-service.js");
const { createIngestMaterialsOrchestrationService } = require("./ingest-materials-orchestration-service.js");
const { createIngestResultPersistenceService } = require("./ingest-result-persistence-service.js");
const {
  createEntryCompanySummaryGuard,
  enforceApprovedIngestEntries: enforceEntryPublishContentInvariant
} = require("../entry/public.js");
const { enqueueIngestAutoLintJob, prepareIngestAutoLintJob } = require("./ingest-auto-lint-job.js");
const { createLocalIngestStateAdapter } = require("../storage/local/ingest-state-adapter.js");
const {
  createCompanyMaterialSourceIdentityService
} = require("../company/public.js");
const {
  createCompanyResearchIdentityContextService
} = require("../company/public.js");

function createIngestService({
  readState,
  readClientState = null,
  writeState,
  appendAuditEvent,
  crawlerService,
  researchAgentService,
  industryResearchService = null,
  modelAnalysisService,
  documentExtractionService = null,
  entityExtractionService = null,
  materialArchive,
  templates,
  intakeRules,
  investmentFieldTaxonomy,
  minParsedTextLength,
  throwIfAborted,
  id,
  now,
  normalizer,
  autoApproveDraft = null,
  refreshCommittedCompanyDirectoryClassification = null,
  autoLintState = null,
  ingestStateRepository = null,
  modelBudgetContextService = null,
  companyEvidenceService = createCompanyEvidenceService(),
  companyQualityPolicy = null,
  companyResearchPlanService = createCompanyResearchPlanService(),
  resolveCrawlerServiceForMaterial = null,
  enqueuePersistedJob = null,
  eventBus = null,
  companyGenerationBudgetMs = DEFAULT_COMPANY_GENERATION_BUDGET_MS
}) {
  const stateRepository = ingestStateRepository || createLocalIngestStateAdapter({
    readState,
    readClientState,
    writeState,
    appendAuditEvent
  });
  const audit = createAuditRecorder(appendAuditEvent);
  const companyMaterialSourceIdentityService = createCompanyMaterialSourceIdentityService({
    modelAnalysisService,
    appendAuditEvent,
    minReadableBodyLength: minParsedTextLength
  });
  const companyResearchIdentityContextService = createCompanyResearchIdentityContextService();
  const timeCompanyGeneration = createCompanyGenerationTimer(appendAuditEvent);
  const {
    isMissingInfo,
    normalizeWikiText
  } = normalizer;
  const { sanitizePublishedCompanySummary } = createEntryCompanySummaryGuard({ normalizeWikiText });
  const enforceApprovedIngestEntries = (state, ingestResults) => enforceEntryPublishContentInvariant({
    state,
    ingestResults,
    sanitizePublishedCompanySummary
  });
  const archiveIndexStep = createArchiveIndexStep({ materialArchive, enqueuePersistedJob, appendAuditEvent });
  const publicEnrichmentStep = createPublicEnrichmentStep({
    crawlerService,
    researchAgentService,
    intakeRules,
    minParsedTextLength,
    throwIfAborted,
    normalizeWikiText,
    companyResearchPlanService,
    companyResearchIdentityContextService,
    filterCompanyMaterialSourcePages: companyMaterialSourceIdentityService.filterMaterialSourcePages,
    resolveCrawlerServiceForMaterial,
    appendAuditEvent
  });
  const analyzeDraftStep = createAnalyzeDraftStep({
    modelAnalysisService,
    templates,
    investmentFieldTaxonomy,
    normalizer,
    appendAuditEvent,
    id,
    now,
    normalizeType,
    inferType,
    inferTitle,
    selectSectionsForAnalysis,
    syncCompanyIntroSection,
    getCompanyTaxonomyFromState,
    entityExtractionService,
    buildSourceRecord,
    buildDraftRecord,
    companyEvidenceService,
    companyQualityPolicy
  });
  const {
    approveGeneratedDraft
  } = createIngestDraftApprovalService({
    autoApproveDraft,
    autoLintState,
    deferCompanyDirectoryClassificationUntilCommitted:
      typeof refreshCommittedCompanyDirectoryClassification === "function",
    prepareApprovalState: stateRepository.prepareApprovalState,
    deferPublicationEffectsUntilCommitted: stateRepository.mode === "repository",
    enqueueAutoLintJob: enqueuePersistedJob
      ? (payload) => prepareIngestAutoLintJob(payload)
      : null
  });
  const {
    maybeSupplementNewCompanyFinancing
  } = createIngestFinancingSupplementService({
    crawlerService,
    resolveCrawlerServiceForMaterial,
    audit,
    isMissingInfo
  });
  const {
    persistIngestResultsWithStaleRetry,
    retainGeneratedResults
  } = createIngestResultPersistenceService({
    ingestStateRepository: stateRepository,
    approveGeneratedDraft,
    refreshCommittedCompanyDirectoryClassification,
    enforceApprovedIngestEntries,
    enqueueAutoLintJob: enqueuePersistedJob
      ? (lint) => enqueueIngestAutoLintJob({ lint, enqueuePersistedJob, appendAuditEvent })
      : null,
    audit
  });
  const {
    ingestMarkdownEntry
  } = createIngestMarkdownEntryService({
    retainGeneratedResults,
    createRepository: createWikiRepository,
    archiveIndexStep,
    approveGeneratedDraft,
    modelAnalysisService,
    audit,
    eventBus,
    id,
    now,
    inferTitle,
    throwIfAborted,
    normalizer
  });
  const {
    ingestMaterial
  } = createIngestCompanyMaterialService({
    createRepository: createWikiRepository,
    analyzeDraftStep,
    archiveIndexStep,
    approveGeneratedDraft,
    maybeSupplementNewCompanyFinancing,
    retainGeneratedResults,
    audit,
    eventBus,
    id,
    now,
    templates,
    throwIfAborted,
    timeCompanyGeneration,
    companyGenerationBudgetMs
  });
  const {
    ingestMaterials
  } = createIngestMaterialsOrchestrationService({
    modelBudgetContextService,
    ingestStateRepository: stateRepository,
    audit,
    createRepository: createWikiRepository,
    documentExtractionService,
    industryResearchService,
    ingestMaterial,
    ingestMarkdownEntry,
    enrichMaterialWithPublicInfo,
    filterCompanyMaterialSourcePages: companyMaterialSourceIdentityService.filterMaterialSourcePages,
    persistIngestResultsWithStaleRetry,
    enqueueVectorIndexJobsFromResults,
    reportCompanyResearchGroupProgress,
    timeCompanyGeneration,
    throwIfAborted,
    now
  });
  const researchCompany = createResearchCompanyAction({
    crawlerService,
    stateRepository,
    ingestMaterial,
    approveGeneratedDraft,
    persistIngestResultsWithStaleRetry,
    enqueueVectorIndexJobsFromResults,
    audit,
    now
  });

  return {
    ingestMaterials,
    ingestMaterial,
    researchCompany,
    enrichMaterialWithPublicInfo
  };

  function enrichMaterialWithPublicInfo(material, requestedCompanyName, context = {}) {
    return publicEnrichmentStep.enrichMaterialWithPublicInfo(
      material,
      requestedCompanyName,
      context
    );
  }

  async function enqueueVectorIndexJobsFromResults(results = []) {
    const jobs = (Array.isArray(results) ? results : [])
      .flatMap((result) => result?.vectorIndexJobs || []);
    for (const job of jobs) {
      await enqueueMaterialVectorIndexJob(job, {
        enqueuePersistedJob,
        appendAuditEvent
      }).catch((error) => audit.record("postgres.vector_index.queue_failed", {
        actor: "资料向量索引",
        sourceId: job?.payload?.sourceId || "",
        companyName: job?.payload?.companyName || "",
        archivePath: job?.payload?.archivePath || "",
        jobId: job?.jobId || "",
        reason: error.message || String(error)
      }).catch(() => {}));
    }
  }
}

function createResearchCompanyAction({
  crawlerService,
  stateRepository,
  ingestMaterial,
  approveGeneratedDraft,
  persistIngestResultsWithStaleRetry,
  enqueueVectorIndexJobsFromResults,
  audit,
  now
}) {
  return async function researchCompany(payload) {
    const companyName = String(payload.companyName || "").trim();
    const urls = Array.isArray(payload.urls)
      ? payload.urls.map((url) => String(url).trim()).filter(Boolean)
      : [];
    if (!companyName) return Result.fail("公司名称不能为空");

    const fetchedSources = [];
    for (const url of urls.slice(0, 5)) {
      const fetched = await crawlerService.fetchPublicPage(url);
      if (fetched.text) fetchedSources.push(fetched);
    }

    const text = fetchedSources.length
      ? fetchedSources.map((item, index) => `来源${index + 1}：${item.title}\n${item.text}`).join("\n\n")
      : `请基于可公开确认的信息，为公司「${companyName}」生成 Wiki 草稿。若无法确认，请明确标记“待人工确认”。`;

    const material = {
      title: `${companyName} 空公司条目补全`,
      text,
      path: fetchedSources.length ? fetchedSources.map((item) => item.url).join(" ; ") : `ai-public-profile://${companyName}`,
      version: fetchedSources.length ? `fetched:${new Date().toISOString()}` : "ai-public-profile-v1",
      syncedAt: now()
    };
    const state = await stateRepository.loadContext({
      companyName,
      entryName: companyName,
      entryType: "公司",
      sourceFingerprints: [buildSourceFingerprint(material)]
    });
    const ingestResult = await ingestMaterial(state, material, {
      uploader: payload.actor || "公司补全任务",
      channel: fetchedSources.length ? "互联网抓取" : "AI 公开信息整理",
      sourceType: fetchedSources.length ? "互联网检索资料" : "AI 分析结果",
      autoApprove: false
    });
    const draft = ingestResult.draft;
    draft.title = companyName;
    draft.type = "公司";
    draft.tags = Array.from(new Set(["公司", "AI 补全", ...(fetchedSources.length ? ["互联网抓取"] : ["待人工确认"])]));
    const approvalOptions = {
      reviewer: payload.actor || "公司补全任务",
      channel: fetchedSources.length ? "互联网抓取" : "AI 公开信息整理"
    };
    const autoApproval = await approveGeneratedDraft(state, draft, approvalOptions);
    ingestResult.autoApproval = autoApproval;

    const persisted = await persistIngestResultsWithStaleRetry({
      state,
      ingestResults: [ingestResult],
      options: approvalOptions,
      forceApprove: true,
      auditType: "company.research.stale_retry",
      auditDetail: {
        actor: payload.actor || "公司补全任务",
        companyName,
        fetchedUrls: fetchedSources.length,
        mode: fetchedSources.length ? "url-fetch" : "ai-public-profile"
      }
    });
    const persistedResult = persisted.ingestResults[0] || ingestResult;
    await enqueueVectorIndexJobsFromResults(persisted.ingestResults || [persistedResult]);
    await audit.record("company.research", {
      actor: payload.actor || "公司补全任务",
      companyName,
      fetchedUrls: fetchedSources.length,
      mode: fetchedSources.length ? "url-fetch" : "ai-public-profile"
    });
    return {
      ok: true,
      state: persisted.state,
      draftId: draft.id,
      entryId: persistedResult.autoApproval?.entryId || "",
      autoApproved: Boolean(persistedResult.autoApproval?.ok),
      ...(persistedResult.autoApproval?.publicationVersion ? { publicationVersion: persistedResult.autoApproval.publicationVersion } : {}),
      fetchedSources
    };
  };
}

function createCompanyGenerationTimer(appendAuditEvent) {
  return (operation, label, context, meta, run) => timeOperation({
    appendAuditEvent,
    eventType: "ingest.company_generation.timing",
    operation,
    label,
    context,
    meta,
    run
  });
}

module.exports = { createIngestService };
