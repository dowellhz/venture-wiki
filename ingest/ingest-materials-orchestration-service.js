const { publicationRequestIdentity, restorePublicationCheckpoint } = require("./ingest-publication-checkpoint.js");
const { Result } = require("../shared/result.js");
const { prepareIngestMaterials, normalizeIncomingMaterial } = require("../ingest-pipeline/prepare-materials.js");
const {
  createIngestCheckpointManager,
  buildIngestMaterialCheckpointKey,
  buildCompanyResearchGroupCheckpoint
} = require("../ingest-pipeline/ingest-checkpoint.js");
const {
  PrepareMaterialsStep,
  PublicEnrichmentStep,
  createIngestMaterialPipeline
} = require("../ingest-pipeline/ingest-material-pipeline.js");
const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
const {
  createMaterialEnrichmentCheckpointContext
} = require("./material-enrichment-checkpoint-context.js");
const {
  applyPublishPolicyToOptions,
  resolveIngestPublishPolicy
} = require("./ingest-publish-policy.js");
const {
  normalizeEntryTypeOption,
  shortenExtractionError,
  timingMeta
} = require("./ingest-utils.js");

function createIngestMaterialsOrchestrationService({
  ingestStateRepository,
  modelBudgetContextService = null,
  audit,
  createRepository = null,
  documentExtractionService = null,
  industryResearchService = null,
  ingestMaterial,
  ingestMarkdownEntry,
  enrichMaterialWithPublicInfo,
  filterCompanyMaterialSourcePages = async ({ material }) => material,
  persistIngestResultsWithStaleRetry,
  enqueueVectorIndexJobsFromResults,
  reportCompanyResearchGroupProgress,
  timeCompanyGeneration,
  throwIfAborted,
  now
}) {
  const resolveUploadedMaterial = (material, context = {}) => resolveUploadedMaterialWithService(documentExtractionService, material, context);
  const buildIndustryResearchMaterial = (entryName, context = {}) => researchIndustryMaterial(industryResearchService, entryName, context);
  const ingestMaterials = createIngestMaterialsEntry({
    modelBudgetContextService, timeCompanyGeneration,
    runCore: (payload, context) => ingestMaterialsCore(payload, context)
  });

  async function ingestMaterialsCore(payload, context = {}) {
    throwIfAborted(context.signal);
    const { companyName, normalizedMaterials, options } = prepareIngestMaterials(payload);
    options.executionLease = context.executionLease || null;
    const entryType = normalizeEntryTypeOption(options.entryType);
    const includeResponseState = payload.background !== true;
    const invalidInput = validatePreparedIngestInput({ entryType, companyName, options, normalizedMaterials });
    if (invalidInput) return invalidInput;
    context.ingestPublicationIdentity = publicationRequestIdentity(payload, context);
    const publicationResume = restorePublicationCheckpoint(context);
    if (publicationResume && ingestStateRepository.mode !== "repository") {
      throw Object.assign(new Error("持久化发布恢复需要权威 Repository"), { code: "INGEST_PUBLICATION_REPOSITORY_REQUIRED" });
    }
    if (entryType === "行业" && !publicationResume) {
      const researchMaterial = await buildIndustryResearchMaterial(options.entryName, {
        ...context,
        researchTemplate: options.researchTemplate,
        researchRequirements: options.researchRequirements
      });
      normalizedMaterials.splice(0, normalizedMaterials.length, researchMaterial);
      options.autoApprove = researchMaterial.autoPublishEligible !== false;
      options.bypassQualityGate = researchMaterial.autoPublishEligible !== false;
      options.qualityProfile = researchMaterial.researchPlan?.qualityProfile || options.qualityProfile || "";
    }
    const state = publicationResume?.state || await ingestStateRepository.loadContext({
      companyName,
      entryName: options.entryName || "",
      entryType,
      sourceFingerprints: normalizedMaterials.map(buildSourceFingerprint).filter(Boolean)
    });
    const existingCompanyEntry = resolveExistingCompanyEntry(entryType, companyName, state, createRepository);
    context.reportProgress?.({
      stage: "prepare",
      stageIndex: 0,
      message: `已接收 ${normalizedMaterials.length} 份资料，正在准备入库。`,
      detail: normalizedMaterials.map((material) => material.title || "未命名资料").join("；")
    });

    const ingestResults = publicationResume?.ingestResults || [];
    const checkpointManager = createIngestCheckpointManager(context);
    for (const [materialIndex, material] of (publicationResume ? [] : normalizedMaterials).entries()) {
      throwIfAborted(context.signal);
      const checkpointKey = buildIngestMaterialCheckpointKey(material, materialIndex, buildSourceFingerprint);
      const materialCheckpoint = checkpointManager.getMaterial(checkpointKey);
      context.reportProgress?.(entryType === "公司"
        ? {
            stage: "public-enrichment",
            stageIndex: 1,
            message: `正在检索「${companyName}」公开资料，并按上传资料优先级合并。`,
            detail: `当前资料：${material.title || "未命名资料"}`
          }
        : {
            stage: "markdown-extract",
            stageIndex: 1,
            message: `正在解析「${material.title || "未命名资料"}」并提取 Markdown 原文。`,
            detail: `入库类型：${entryType}`
          });
      const materialPreparation = await createIngestMaterialPipeline([
        new PrepareMaterialsStep({
          process: async (pipelineContext) => {
            const incomingMaterial = normalizeIncomingMaterial(pipelineContext.material, companyName, now);
            const resolvedMaterial = pipelineContext.materialCheckpoint.resolvedMaterial || await timeCompanyGeneration(
              "resolveUploadedMaterial",
              "解析上传资料",
              context,
              timingMeta(companyName, pipelineContext.material, { materialIndex }),
              () => resolveUploadedMaterial(incomingMaterial, context)
            );
            if (entryType === "公司" && !pipelineContext.materialCheckpoint.resolvedMaterial) {
              await checkpointManager.patchMaterial(checkpointKey, { resolvedMaterial });
            }
            return { ...pipelineContext, incomingMaterial, resolvedMaterial };
          }
        }),
        new PublicEnrichmentStep({
          process: async (pipelineContext) => {
            const preparedMaterial = entryType === "公司"
              ? (pipelineContext.materialCheckpoint.preparedMaterial || await prepareCompanyMaterial({
                  material: withExistingCompanyEntry(pipelineContext.resolvedMaterial, existingCompanyEntry),
                  companyName,
                  context,
                  materialIndex,
                  checkpointKey,
                  materialCheckpoint: pipelineContext.materialCheckpoint,
                  checkpointManager,
                  enrichMaterialWithPublicInfo,
                  filterCompanyMaterialSourcePages,
                  timeCompanyGeneration
                }))
              : pipelineContext.resolvedMaterial;
            return { ...pipelineContext, preparedMaterial };
          }
        })
      ]).execute({ material, materialIndex, checkpointKey, materialCheckpoint });
      const preparedMaterial = materialPreparation.preparedMaterial;
      await ingestStateRepository.refreshContext?.(state, {
        companyName,
        entryName: options.entryName || "",
        entryType,
        sourceFingerprints: [buildSourceFingerprint(preparedMaterial)].filter(Boolean)
      });
      if (entryType === "公司") {
        const latestMaterialCheckpoint = checkpointManager.getMaterial(checkpointKey);
        const companyResearchGroups = latestMaterialCheckpoint.companyResearchGroups
          || buildCompanyResearchGroupCheckpoint(preparedMaterial.researchPlan);
        if (!materialCheckpoint.preparedMaterial || !latestMaterialCheckpoint.companyResearchGroups) {
          await checkpointManager.patchMaterial(checkpointKey, { preparedMaterial, companyResearchGroups });
        }
        reportCompanyResearchGroupProgress(context, companyResearchGroups, {
          stage: "company-research-plan",
          stageIndex: 1,
          title: preparedMaterial.title || companyName,
          prefix: "公司研究计划已生成"
        });
      }
      context.reportProgress?.({
        stage: entryType === "公司" ? "ai-analysis" : "markdown-entry",
        stageIndex: 2,
        message: entryType === "公司"
          ? `公开资料检索完成，正在执行 RAG 召回并交给 DeepSeek 整理「${preparedMaterial.title}」。`
          : `Markdown 原文已提取，正在写入「${entryType}」栏目。`,
        detail: entryType === "公司"
          ? `公开网页：${preparedMaterial.publicPages?.length || 0}；来源优先级：${preparedMaterial.sourcePriority || "未标记"}`
          : `正文长度：${String(preparedMaterial.text || "").length}`
      });
      const policy = resolveIngestPublishPolicy({ entryType, options, material: preparedMaterial });
      const effectiveOptions = applyPublishPolicyToOptions(options, policy);
      if (policy.requiresHumanReview) {
        await audit.record("ingest.publish_policy.review_required", {
          actor: options.uploader || "入库任务",
          title: preparedMaterial.title || companyName,
          entryType,
          reasons: policy.reasons
        }).catch(() => {});
        context.reportProgress?.({
          stage: "write-review",
          stageIndex: 3,
          status: "warn",
          message: `「${preparedMaterial.title || companyName}」需要人工审核后发布。`,
          detail: policy.reasons.join("；")
        });
      }
      ingestResults.push(entryType === "公司"
        ? await timeCompanyGeneration(
            "ingestMaterial",
            "单份资料生成草稿",
            context,
            timingMeta(companyName, preparedMaterial, { materialIndex }),
            () => ingestMaterial(state, preparedMaterial, effectiveOptions, context, { checkpointKey, checkpointManager })
          )
        : await ingestMarkdownEntry(state, preparedMaterial, effectiveOptions, context, { checkpointKey, checkpointManager }));
    }

    context.reportProgress?.({
      stage: "write-review",
      stageIndex: 3,
      status: options.autoApprove === false ? "warn" : undefined,
      message: options.autoApprove === false
        ? "AI 更新已生成，正文已保留为可见草稿。"
        : "AI 更新已生成，正在自动确认并发布。",
      detail: options.autoApprove === false
        ? `新增草稿：${normalizedMaterials.length}；等待证据修复或人工复核`
        : `新增草稿：${normalizedMaterials.length}`
    });
    const persisted = await timeCompanyGeneration("persistIngestResults", "写入入库结果", context, {
      companyName,
      entryType,
      materialCount: normalizedMaterials.length
    }, () => persistIngestResultsWithStaleRetry({
      state,
      ingestResults,
      context,
      options,
      includeResponseState,
      auditType: "materials.ingest.stale_retry",
      auditDetail: {
        actor: options.uploader,
        channel: options.channel,
        addedDrafts: normalizedMaterials.length,
        files: normalizedMaterials.map((material) => material.title || "未命名资料")
      }
    }));
    const persistedState = persisted.state;
    const persistedResults = persisted.ingestResults;
    await timeCompanyGeneration("enqueueVectorIndexJobs", "排队资料向量索引", context, {
      companyName,
      entryType,
      materialCount: persistedResults.length
    }, () => enqueueVectorIndexJobsFromResults(persistedResults));
    await audit.record("materials.ingest", {
      actor: options.uploader,
      channel: options.channel,
      addedDrafts: normalizedMaterials.length,
      files: normalizedMaterials.map((material) => material.title || "未命名资料")
    });
    const publishedResult = [...persistedResults].reverse().find((item) => item?.autoApproval?.entryId);
    const latestResult = persistedResults.at(-1) || {};
    const entryTitle = publishedResult?.autoApproval?.entryTitle || latestResult.draft?.title || companyName;
    return {
      ok: true,
      state: persistedState,
      addedDrafts: normalizedMaterials.length,
      draftId: latestResult.draft?.id || "",
      entryId: publishedResult?.autoApproval?.entryId || "",
      entryTitle,
      companyName: entryTitle,
      autoApproved: Boolean(publishedResult?.autoApproval?.ok),
      ...(publishedResult?.autoApproval?.publicationVersion ? { publicationVersion: publishedResult.autoApproval.publicationVersion } : {}),
      updatedExisting: Boolean(publishedResult?.autoApproval?.updatedExisting),
      stateRefreshRequired: !includeResponseState
    };
  }

  return {
    ingestMaterials,
    ingestMaterialsCore,
    resolveUploadedMaterial,
    buildIndustryResearchMaterial
  };
}

function createIngestMaterialsEntry({ modelBudgetContextService, timeCompanyGeneration, runCore }) {
  return async (payload, context = {}) => {
    if (modelBudgetContextService) {
      const prepared = await modelBudgetContextService.prepare(payload, context);
      if (!prepared.ok) return prepared;
      context = prepared.context;
    }
    return timeCompanyGeneration("ingestMaterials", "公司资料入库总耗时", context, {
      companyName: payload.companyName || payload.entryName || "",
      channel: payload.channel || "",
      materialCount: Array.isArray(payload.materials) ? payload.materials.length : 0
    }, () => runCore(payload, context));
  };
}

function validatePreparedIngestInput({ entryType, companyName, options, normalizedMaterials }) {
  if (entryType === "公司" && !companyName) return Result.fail("公司名称不能为空", { state: null });
  if (entryType === "行业" && !options.entryName) {
    return Result.fail("行业入库必须填写条目名称，用条目名称执行 Open Deep Research。", { state: null });
  }
  if (entryType !== "公司" && !options.entryName && !normalizedMaterials.length) {
    return Result.fail("条目名称不能为空", { state: null });
  }
  return null;
}

async function prepareCompanyMaterial({
  material,
  companyName,
  context,
  materialIndex,
  checkpointKey,
  materialCheckpoint,
  checkpointManager,
  enrichMaterialWithPublicInfo,
  filterCompanyMaterialSourcePages,
  timeCompanyGeneration
}) {
  const enrichmentContext = createMaterialEnrichmentCheckpointContext({
    context,
    checkpointKey,
    materialCheckpoint,
    checkpointManager
  });
  const enrichedMaterial = await timeCompanyGeneration(
    "publicEnrichment",
    "公开资料检索与补全",
    context,
    timingMeta(companyName, material, { materialIndex }),
    () => enrichMaterialWithPublicInfo(material, companyName, enrichmentContext)
  );
  const reviewedMaterial = await timeCompanyGeneration(
    "sourceIdentityReview",
    "公开资料主体审校",
    context,
    timingMeta(companyName, enrichedMaterial, { materialIndex }),
    () => filterCompanyMaterialSourcePages({ companyName, material: enrichedMaterial, context })
  );
  const { existingEntry, ...persistableMaterial } = reviewedMaterial;
  return persistableMaterial;
}

function resolveExistingCompanyEntry(entryType, companyName, state, createRepository) {
  if (entryType !== "公司" || typeof createRepository !== "function") return null;
  return createRepository(state).findCompanyEntryByNameOrAlias({ title: companyName });
}

function withExistingCompanyEntry(material, existingEntry) {
  return existingEntry ? { ...material, existingEntry } : material;
}

async function resolveUploadedMaterialWithService(documentExtractionService, material, context = {}) {
  const stagedPath = material.stagedPath || material.uploadedFile?.stagedPath || "";
  if (!material.dataBase64 && !stagedPath) return material;
  if (!documentExtractionService?.extractFile) throw new Error("后端文件解析服务未启用");
  context.reportProgress?.({
    stage: "prepare",
    stageIndex: 0,
    message: `正在后台解析上传文件「${material.title || "未命名资料"}」。`,
    detail: "文件已上传到后端，解析完成后会继续检索和生成草稿。"
  });
  const extracted = await documentExtractionService.extractFile({
    filename: material.title || "uploaded-file",
    mime: material.mime || "",
    size: material.size || 0,
    dataBase64: material.dataBase64,
    extractionContext: context,
    signal: context.signal,
    stagedPath
  });
  if (!extracted.ok) throw new Error(`读取文件失败：${shortenExtractionError(extracted.error)}`);
  return {
    ...material,
    text: extracted.markdown || extracted.text || material.text || "",
    assets: [...(material.assets || []), ...(extracted.assets || [])],
    extractionEngine: extracted.engine || "",
    stagedPath: extracted.stagedPath || material.stagedPath || ""
  };
}

async function researchIndustryMaterial(industryResearchService, entryName, context = {}) {
  if (!industryResearchService?.researchIndustry) {
    throw new Error("行业 Deep Research 服务未启用，请配置 Open Deep Research 后再入库行业条目。");
  }
  return industryResearchService.researchIndustry(entryName, context);
}

module.exports = {
  createIngestMaterialsOrchestrationService,
  prepareCompanyMaterial
};
