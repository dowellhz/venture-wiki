const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { buildSupportingSourceRecord, buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
const {
  AnalyzeDraftStep,
  ArchiveIndexStep,
  createIngestMaterialPipeline
} = require("../ingest-pipeline/ingest-material-pipeline.js");
const {
  markCompanyResearchGroupsAnalyzed,
  summarizeCompanyResearchGroupProgress
} = require("../ingest-pipeline/ingest-checkpoint.js");
const {
  emitDraftFieldPendingEvents,
  emitDraftFieldUpdateEvents,
  findDuplicateSource,
  timingMeta
} = require("./ingest-utils.js");
const {
  DEFAULT_COMPANY_GENERATION_BUDGET_MS,
  createOperationTimeBudget
} = require("../shared/operation-time-budget.js");
const {
  recoverCompanyDraftFinancingFromCandidate
} = require("../company/public.js");

const { completeFinancingAnalysis, buildFinancingSupplementAnalysisContext, FINANCING_SUPPLEMENT_TARGET_SECTIONS } = require("./ingest-financing-analysis.js");

function createIngestCompanyMaterialService({
  createRepository,
  analyzeDraftStep,
  archiveIndexStep,
  approveGeneratedDraft,
  maybeSupplementNewCompanyFinancing,
  retainGeneratedResults = null,
  audit,
  eventBus = null,
  id,
  templates,
  throwIfAborted,
  timeCompanyGeneration,
  companyGenerationBudgetMs = DEFAULT_COMPANY_GENERATION_BUDGET_MS,
  createGenerationBudget = createOperationTimeBudget
}) {
  async function ingestMaterial(state, material, options, context = {}, resume = {}) {
    throwIfAborted(context.signal);
    const repo = createRepository(state);
    const savedMaterial = resume.checkpointManager?.getMaterial?.(resume.checkpointKey) || {};
    const savedAnalysis = savedMaterial.analysisResult || savedMaterial.initialAnalysisResult;
    const duplicate = findDuplicateSource(state, material, "公司");
    if (duplicate && savedAnalysis && duplicate.id !== savedAnalysis.source?.id) {
      throw Object.assign(new Error("已保存分析的来源与当前有效来源不一致，保留草稿并核对"), {
        code: "INGEST_ANALYSIS_SOURCE_CONFLICT", retryable: false
      });
    }
    if (duplicate && !savedAnalysis) {
      await audit.record("source.duplicate.skip", {
        actor: options.uploader || "入库任务",
        title: material.title || "未命名资料",
        duplicateSourceId: duplicate.id,
        sourceFingerprint: duplicate.sourceFingerprint || ""
      });
      return { duplicateSource: duplicate, skipped: true };
    }
    const generationContext = createCompanyGenerationContext(context, {
      durationMs: companyGenerationBudgetMs,
      createGenerationBudget
    });
    const sourceId = savedAnalysis?.source?.id || id("src");
    context.reportProgress?.({
      stage: "ai-analysis",
      stageIndex: 2,
      message: `正在整理「${material.title}」：RAG 召回相关片段并调用 DeepSeek。`,
      detail: `正文长度：${String(material.text || "").length}；公开网页：${material.publicPages?.length || 0}`
    });
    emitDraftFieldPendingEvents(state, {
      title: material.companyName || options.companyName || material.title,
      type: "公司"
    }, context, templates.公司 || []);
    const materialPipelineResult = await createIngestMaterialPipeline([
      new AnalyzeDraftStep({
        process: async (pipelineContext) => {
          const materialCheckpoint = resume.checkpointManager?.getMaterial?.(resume.checkpointKey) || {};
          let analysisResult = materialCheckpoint.analysisResult || null;
          if (analysisResult) {
            await retainGeneratedResults?.([analysisResult], options);
            throwIfAborted(context.signal);
            context.reportProgress?.({
              stage: "ai-analysis",
              stageIndex: 2,
              message: `已恢复「${material.title}」的模型分析结果，继续归档和发布。`,
              detail: `条目：${analysisResult.draft?.title || analysisResult.title || material.title}`
            });
          } else {
            analysisResult = materialCheckpoint.initialAnalysisResult || await timeCompanyGeneration("analyzeAndBuildDraft", "模型分析并构建草稿", generationContext, timingMeta(
              material.companyName || options.companyName || "",
              material
            ), () => analyzeDraftStep.analyzeAndBuildDraft({
              state,
              repo,
              material,
              options,
              sourceId,
              context: generationContext
            }));
            if (!materialCheckpoint.initialAnalysisResult) {
              await retainGeneratedResults?.([analysisResult], options);
              await resume.checkpointManager?.patchMaterial?.(resume.checkpointKey, { initialAnalysisResult: analysisResult });
            }
            throwIfAborted(context.signal);
            analysisResult = await completeFinancingAnalysis({ state, repo, material, options, sourceId,
              context: generationContext, analysisResult, resume, restored: Boolean(materialCheckpoint.initialAnalysisResult) },
            { analyzeDraftStep, maybeSupplementNewCompanyFinancing, retainGeneratedResults, timeCompanyGeneration, audit });
            const financingRecovery = recoverStructuredCandidateFinancing(analysisResult, material);
            if (financingRecovery.changed) {
              analysisResult = { ...analysisResult, draft: financingRecovery.draft };
              await recordStructuredCandidateRecovery(audit, financingRecovery, analysisResult, material, options);
            }
            const latestCheckpoint = resume.checkpointManager?.getMaterial?.(resume.checkpointKey) || {};
            const companyResearchGroups = latestCheckpoint.companyResearchGroups
              ? markCompanyResearchGroupsAnalyzed(latestCheckpoint.companyResearchGroups, {
                  sourceId,
                  draftId: analysisResult.draft?.id || "",
                  draft: analysisResult.draft
                })
              : null;
            await retainGeneratedResults?.([analysisResult], options);
            await resume.checkpointManager?.patchMaterial?.(resume.checkpointKey, companyResearchGroups ? { analysisResult, companyResearchGroups } : { analysisResult });
            if (companyResearchGroups) {
              reportCompanyResearchGroupProgress(context, companyResearchGroups, {
                stage: "company-field-analysis",
                stageIndex: 2,
                title: analysisResult.draft?.title || analysisResult.title || material.title,
                prefix: "公司字段组分析完成"
              });
            }
          }
          return { ...pipelineContext, analysisResult };
        }
      }),
      new ArchiveIndexStep({
        process: async (pipelineContext) => {
          const { source, draft, title, cleanedText } = pipelineContext.analysisResult;
          context.reportProgress?.({
            stage: "archive-vector",
            stageIndex: 3,
            message: `草稿结构化完成，正在归档 Markdown 并写入向量索引。`,
            detail: `条目：${draft.title}；类型：${draft.type}`,
            sourceId: source.id
          });
          const archiveResult = await timeCompanyGeneration("archiveAndIndexMaterial", "归档资料并准备索引", context, timingMeta(title, material, {
            draftId: draft.id,
            sourceId: source.id
          }), () => archiveIndexStep.archiveAndIndexMaterial({ source, material, companyName: title, cleanedText, resume, context }));
          return { ...pipelineContext, archiveResult };
        }
      })
    ]).execute({});
    const { source, draft, title, createdAt } = materialPipelineResult.analysisResult;
    const archiveResult = materialPipelineResult.archiveResult;
    const generationIncomplete = draft.generationState?.status === "incomplete";
    const semanticFallback = draft.generationState?.semanticFallback === true;
    emitDraftFieldUpdateEvents(state, draft, context);
    context.reportProgress?.({
      stage: "write-review",
      stageIndex: 3,
      status: generationIncomplete ? "warn" : undefined,
      message: generationIncomplete
        ? `「${draft.title}」生成不完整，正在保留草稿和来源。`
        : `正在自动确认并发布「${draft.title}」。`,
      detail: generationIncomplete
        ? semanticFallback
          ? `语义字段尚未由模型确认；来源 ID：${source.id}`
          : `模型请求超时 ${Number(draft.generationState.timeoutFailures || 0)} 次；来源 ID：${source.id}`
        : `来源 ID：${source.id}`,
      sourceId: source.id
    });
    const supportingSources = isUsCompanyRadarMaterial(material, options)
      ? buildSupportingSourcesForMaterial({ material, options, createdAt, sourceIdFactory: () => id("src") })
      : [];
    if (supportingSources.length) {
      draft.sourceIds = Array.from(new Set([
        ...(draft.sourceIds || []),
        ...supportingSources.map((item) => item.id)
      ]));
    }
    await retainGeneratedResults?.([{ source, draft, sources: supportingSources }], options);
    repo.addSource(source);
    for (const item of supportingSources) repo.addSource(item);
    repo.addDraft(draft);
    const pipelineItem = { id: id("pipe"), title: material.title, channel: material.channel || options.channel, status: "待更新", stepsDone: 5, createdAt };
    repo.addPipelineItem(pipelineItem);
    await emitDraftCreatedEvent({ draft, source, pipelineItem, material, options });
    if (generationIncomplete) {
      await audit.record("ingest.company_generation.draft_retained", {
        actor: options.uploader || options.actor || "入库任务",
        draftId: draft.id,
        title: draft.title,
        timeoutFailures: draft.generationState.timeoutFailures,
        circuitOpen: draft.generationState.circuitOpen,
        semanticFallback,
        generationReason: draft.generationState.reason || "",
        reason: semanticFallback
          ? "unverified_semantic_fallback"
          : "model_timeout_incomplete_generation"
      });
      context.reportProgress?.({
        stage: "write-review",
        stageIndex: 3,
        status: "warn",
        message: semanticFallback
          ? `「${draft.title}」的语义分析尚未由模型确认，已有内容已保留为可见草稿。`
          : `「${draft.title}」生成期间发生模型超时，已有内容已保留为可见草稿。`,
        detail: "系统不会发布不完整结果；雷达任务将进入自动恢复，其他任务可从草稿重试。",
        sourceId: source.id
      });
    }
    const autoApproval = await timeCompanyGeneration("approveGeneratedDraft", "自动审批发布草稿", context, timingMeta(title, material, {
      draftId: draft.id,
      sourceId: source.id
    }), () => approveGeneratedDraft(state, draft, generationIncomplete
      ? { ...options, autoApprove: false }
      : options, context));
    return { source, sources: supportingSources, draft, pipelineItem, autoApproval, vectorIndexJobs: collectVectorIndexJobs(archiveResult) };
  }

  async function emitDraftCreatedEvent({ draft, source, pipelineItem, material, options }) {
    if (!eventBus?.emit) return;
    await eventBus.emit(ENTRY_EVENTS.DRAFT_CREATED, {
      actor: options.actor || options.reviewer || "资料入库",
      draft,
      draftId: draft.id,
      title: draft.title,
      type: draft.type,
      source,
      sourceId: source.id,
      pipelineItem,
      channel: material.channel || options.channel || ""
    });
  }

  return { ingestMaterial };
}

function recoverStructuredCandidateFinancing(analysisResult = {}, material = {}) {
  return recoverCompanyDraftFinancingFromCandidate({
    draft: analysisResult.draft,
    candidate: {
      companyName: material.companyName || analysisResult.title,
      companyIngestCandidate: material.companyIngestCandidate,
      sourceUrl: material.path,
      sourceTitle: material.title,
      sourceText: material.text
    }
  });
}

function recordStructuredCandidateRecovery(audit, recovery, analysisResult, material, options) {
  return audit.record("ingest.financing_radar.structured_candidate_applied", {
    actor: options.uploader || options.actor || "入库任务",
    title: analysisResult.title || material.companyName || material.title || "",
    draftId: analysisResult.draft?.id || "",
    recoveredSections: recovery.recoveredSections
  });
}

function createCompanyGenerationContext(context = {}, {
  durationMs = DEFAULT_COMPANY_GENERATION_BUDGET_MS,
  createGenerationBudget = createOperationTimeBudget
} = {}) {
  return {
    ...context,
    companyAnalysisCache: context.companyAnalysisCache || {},
    companyGenerationBudget: context.companyGenerationBudget || createGenerationBudget({ durationMs })
  };
}


function buildSupportingSourcesForMaterial({
  material = {},
  options = {},
  createdAt,
  sourceIdFactory
} = {}) {
  const seen = new Set([buildSourceFingerprint(material)]);
  return (Array.isArray(material.supportingSources) ? material.supportingSources : [])
    .map((source) => buildSupportingSourceRecord({
      sourceId: sourceIdFactory(),
      source: {
        ...source,
        sourceType: source.sourceType || material.sourceType || options.sourceType,
        channel: source.channel || material.channel || options.channel
      },
      options,
      createdAt
    }))
    .filter((source) => {
      const key = source.sourceFingerprint || source.path || source.title;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return Boolean(String(source.parsedText || source.path || "").trim());
    })
    .slice(0, 8);
}

function isUsCompanyRadarMaterial(material = {}, options = {}) {
  const markers = [
    material.origin,
    material.jobOrigin,
    material.channel,
    material.sourceType,
    material.uploader,
    options.origin,
    options.jobOrigin,
    options.channel,
    options.sourceType,
    options.uploader,
    ...(Array.isArray(material.tags) ? material.tags : []),
    ...(Array.isArray(options.tags) ? options.tags : [])
  ].map((value) => String(value || "").trim().toLowerCase());
  return markers.some((value) => value === "us" || value.includes("us_company") || value.includes("us公司") || value.includes("us雷达"));
}

function reportCompanyResearchGroupProgress(context = {}, groupCheckpoint = {}, { stage, stageIndex, title, prefix } = {}) {
  const summary = summarizeCompanyResearchGroupProgress(groupCheckpoint);
  if (!summary) return;
  context.reportProgress?.({
    stage,
    stageIndex,
    message: `${prefix}：${title || "公司"} ${summary.summary}`,
    detail: summary.label ? `当前字段组：${summary.label}` : "",
    companyResearchGroup: summary.key,
    companyResearchGroupLabel: summary.label,
    companyResearchGroupStatus: summary.status,
    companyResearchGroupSummary: summary.summary
  });
}

function collectVectorIndexJobs(archiveResult = {}) {
  return archiveResult?.vectorIndexJob ? [archiveResult.vectorIndexJob] : [];
}

module.exports = {
  FINANCING_SUPPLEMENT_TARGET_SECTIONS,
  buildFinancingSupplementAnalysisContext,
  createCompanyGenerationContext,
  createIngestCompanyMaterialService,
  buildSupportingSourcesForMaterial,
  isUsCompanyRadarMaterial,
  reportCompanyResearchGroupProgress,
  collectVectorIndexJobs
};
