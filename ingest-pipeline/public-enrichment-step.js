const { buildFinancingRoundSupplementQueries } = require("../radar-company/round-supplement.js");
const { timeOperation } = require("../shared/timing-service.js");
const { hasUploadedEvidence } = require("../ingest/ingest-publish-policy.js");
const { dedupePublicPages } = require("../ingest/ingest-utils.js");
const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  createCompanyProfileFirstResearchService
} = require("../company/research/company-profile-first-research-service.js");
const {
  PUBLIC_ENRICHMENT_PIPELINE_DEFINITION
} = require("./public-enrichment-pipeline-definition.js");
const { buildCompanyEvidenceArtifact } = require("./public-enrichment-evidence.js");

function createPublicEnrichmentStep({
  crawlerService,
  researchAgentService,
  intakeRules,
  minParsedTextLength,
  throwIfAborted,
  normalizeWikiText,
  companyResearchPlanService = null,
  companyResearchIdentityContextService = null,
  appendAuditEvent = async () => {},
  companyProfileFirstResearchService = createCompanyProfileFirstResearchService({
    appendAuditEvent,
    minReadableBodyLength: minParsedTextLength
  }),
  filterCompanyMaterialSourcePages = async ({ material }) => material,
  resolveCrawlerServiceForMaterial = null
}) {
  async function enrichMaterialWithPublicInfo(material, requestedCompanyName, context = {}) {
    throwIfAborted(context.signal);
    const companyName = resolveRequestedCompanyName(material, requestedCompanyName);
    const inputText = normalizeWikiText(material.text || "", { keepParagraphs: true }).trim();
    const uploadedText = hasUploadedEvidence({ ...material, text: inputText }) ? inputText : "";
    const seededPublicText = uploadedText ? "" : inputText;
    if (!companyName) return { ...material, text: inputText, uploadedText };
    const baseResearchPlan = resolveBaseResearchPlan(
      companyResearchPlanService,
      companyName,
      material,
      inputText
    );
    const companyIdentityContext = resolveCompanyIdentityContext(
      companyResearchIdentityContextService,
      companyName,
      material
    );
    const activeCrawlerService = resolveCrawlerServiceForMaterial
      ? (resolveCrawlerServiceForMaterial({
          ...material,
          companyName,
          type: material.type || "公司"
        }, { ...context, companyName, entryType: context.entryType || "公司" }) || crawlerService)
      : crawlerService;

    const stageCheckpoint = createPipelineStageCheckpointService({
      context,
      namespace: "publicEnrichment",
      taskId: context.publicEnrichmentTaskId || `${companyName}:${material.title || "material"}`,
      inputRevision: buildPipelineInputRevision({ material, companyName }),
      modelRevision: context.modelRevision || "runtime",
      designVersion: PUBLIC_ENRICHMENT_PIPELINE_DEFINITION.designVersion,
      promptVersion: "company-research-v1",
      stages: PUBLIC_ENRICHMENT_PIPELINE_DEFINITION.checkpointStages,
      budget: PUBLIC_ENRICHMENT_PIPELINE_DEFINITION.budget
    });

    const profileFirstResult = await runCheckpointedStage(stageCheckpoint, "profile-first", () => timeCompanyGeneration(
      "profileFirstResearch",
      "融资发现源完整资料检索",
      context,
      {
        companyName,
        sourceTitle: material.title || "",
        textLength: inputText.length
      },
      () => companyProfileFirstResearchService.researchDiscoverySeed({
        material,
        companyName,
        researchPlan: baseResearchPlan,
        crawlerService: activeCrawlerService,
        context: {
          ...context,
          companyIdentityContext
        }
      }),
      appendAuditEvent
    ));
    const profileFirst = normalizeProfileFirstResult(profileFirstResult);

    const fallbackPublicInfo = profileFirst.evidenceReady
      ? { urls: [], pages: [], text: "" }
      : await runCheckpointedStage(stageCheckpoint, "fallback-public-info", () => timeCompanyGeneration(
      "fetchPublicInfo",
      "公开网页检索",
      context,
      {
        companyName,
        sourceTitle: material.title || "",
        textLength: uploadedText.length
      },
      () => safeFetchPublicInfo(activeCrawlerService, companyName, {
        ...context,
        companyIdentityContext
      }),
      appendAuditEvent
    ));
    const publicInfo = mergePublicInfo(profileFirst, fallbackPublicInfo);
    const discoveredPublicPages = dedupePublicPages([
      ...(Array.isArray(material.publicPages) ? material.publicPages : []),
      ...(Array.isArray(publicInfo.pages) ? publicInfo.pages : [])
    ]);
    const reviewedInitialMaterial = await runCheckpointedStage(stageCheckpoint, "identity-review", () => reviewCompanyPages({
      ...material,
      companyName,
      uploadedText,
      companyIdentityContext,
      publicPages: discoveredPublicPages
    }, context, "首轮公开资料主体审校", filterCompanyMaterialSourcePages));
    const publicPages = reviewedInitialMaterial.publicPages || [];
    const urls = Array.from(new Set([
      ...(Array.isArray(publicInfo.urls) ? publicInfo.urls : []),
      ...publicPages.map((page) => page.url).filter(Boolean)
    ]));
    const fetchedPublicText = normalizeWikiText(publicInfo.text || "", { keepParagraphs: true }).trim();
    const publicText = [seededPublicText, fetchedPublicText].filter(Boolean).join("\n\n").trim();
    const searchSummaryText = publicText ? "" : activeCrawlerService.buildSearchSummaryMaterialText(companyName, publicPages);
    const hasInitialPublicEvidence = hasUsablePublicEvidence(publicPages, publicText, minParsedTextLength);
    const baseMergedText = [
      uploadedText ? `--- 来源分组：上传资料正文（最高可信度；此行不是正文，不得写入条目）---\n${uploadedText}` : "",
      publicText ? `--- 来源分组：互联网公开资料（最低可信度；仅补充缺失信息；此行不是正文，不得写入条目）---\n${publicText}` : "",
      !publicText && searchSummaryText ? `--- 来源分组：互联网搜索线索（最低可信度；仅供待人工核验；此行不是正文，不得写入条目）---\n${searchSummaryText}` : ""
    ].filter(Boolean).join("\n\n").trim();
    const researchResult = await runCheckpointedStage(stageCheckpoint, "ai-research", () => timeCompanyGeneration(
      "researchAgentEnrichment",
      "AI 关键词补充检索",
      context,
      {
        companyName,
        sourceTitle: material.title || "",
        textLength: baseMergedText.length
      },
      () => safeEnrichResearch(researchAgentService, {
        ...material,
        text: baseMergedText || uploadedText,
        uploadedText,
        publicPages,
        companyIdentityContext,
        companyName,
        researchPlan: baseResearchPlan,
        sourcePriority: uploadedText ? "upload-first" : "public-only"
      }, {
        ...context,
        companyIdentityContext,
        reviewCompanyResearchPages: async ({ pages, actor }) => reviewCompanyPages({
          ...material,
          companyName,
          uploadedText,
          companyIdentityContext,
          publicPages: pages
        }, context, actor, filterCompanyMaterialSourcePages)
      }),
      appendAuditEvent
    ));
    const researchText = normalizeWikiText(researchResult.text || "", { keepParagraphs: true }).trim();
    const financingContext = [baseMergedText, researchText].filter(Boolean).join("\n\n");
    const financingSupplement = await runCheckpointedStage(stageCheckpoint, "financing-supplement", () => timeCompanyGeneration(
      "fetchFinancingRoundSupplement",
      "融资轮次补搜",
      context,
      {
        companyName,
        sourceTitle: material.title || "",
        textLength: financingContext.length
      },
      () => safeFetchFinancingRoundSupplement(activeCrawlerService, companyName, financingContext, context),
      appendAuditEvent
    ));
    const financingText = normalizeWikiText(financingSupplement.text || "", { keepParagraphs: true }).trim();
    const enrichedMaterial = buildEnrichedMaterialResult({
      material, inputText, uploadedText, companyName, urls, publicPages, publicText,
      searchSummaryText, baseMergedText, hasInitialPublicEvidence, researchResult,
      researchText, financingSupplement, financingText, profileFirst, baseResearchPlan,
      companyResearchPlanService, normalizeWikiText, intakeRules, minParsedTextLength
    });
    const evidenceArtifact = await runCheckpointedStage(stageCheckpoint, "evidence-normalized", () => (
      buildCompanyEvidenceArtifact({
        enrichedMaterial,
        material,
        uploadedText,
        researchResult,
        financingSupplement,
        companyName,
        context,
        checkpoint: stageCheckpoint.current()
      })
    ));
    return {
      ...enrichedMaterial,
      evidenceBundle: evidenceArtifact.bundle,
      evidenceArtifactRef: evidenceArtifact.artifactRef
    };
  }

  return { enrichMaterialWithPublicInfo };
}

function buildEnrichedMaterialResult(input) {
  const {
    material, inputText, uploadedText, companyName, urls, publicPages, publicText,
    searchSummaryText, baseMergedText, hasInitialPublicEvidence, researchResult,
    researchText, financingSupplement, financingText, profileFirst, baseResearchPlan,
    companyResearchPlanService, normalizeWikiText, intakeRules, minParsedTextLength
  } = input;
  const researchUrls = Array.isArray(researchResult.urls) ? researchResult.urls : [];
  const researchPages = Array.isArray(researchResult.pages) ? researchResult.pages : [];
  const financingPages = Array.isArray(financingSupplement.pages) ? financingSupplement.pages : [];
  const finalPublicPages = dedupePublicPages([...publicPages, ...researchPages, ...financingPages]);
  const hasFinalPublicEvidence = hasUsablePublicEvidence(
    finalPublicPages,
    [publicText, researchText, financingText].join("\n"),
    minParsedTextLength
  );
  const isEmptySearchSummary = isNoPublicEvidenceOnlyText(
    searchSummaryText,
    normalizeWikiText,
    intakeRules.noPublicEvidenceText
  );
  const effectiveBaseMergedText = hasFinalPublicEvidence && !hasInitialPublicEvidence && isEmptySearchSummary
    ? ""
    : baseMergedText;
  const mergedText = [
    effectiveBaseMergedText,
    researchText ? `--- 来源分组：AI 生成关键词补充检索（最低可信度；仅补充缺失信息；此行不是正文，不得写入条目）---\n${researchText}` : "",
    financingText ? `--- 来源分组：融资历史轮次补搜（最低可信度；仅补齐融资历史；此行不是正文，不得写入条目）---\n${financingText}` : ""
  ].filter(Boolean).join("\n\n").trim();
  return {
    ...material,
    text: mergedText || uploadedText || searchSummaryText || intakeRules.noPublicEvidenceText,
    uploadedText,
    identityContextText: inputText,
    companyName,
    originalPath: material.originalPath || material.path || "",
    path: [material.path, ...urls, ...researchUrls].filter(Boolean).join(" ; "),
    version: urls.length || researchUrls.length ? `auto-fetch:${new Date().toISOString()}` : (material.version || "v1"),
    ...resolvePublicMaterialClassification(material, uploadedText),
    publicPages: finalPublicPages,
    researchPlan: companyResearchPlanService?.mergeResearchPlans
      ? companyResearchPlanService.mergeResearchPlans(baseResearchPlan, researchResult.plan || {})
      : (researchResult.plan || baseResearchPlan || { gaps: [], queries: [] }),
    sourcePriority: uploadedText ? "upload-first" : "public-only",
    sourcePriorityText: uploadedText
      ? "第一优先级：上传资料正文；第二优先级：现有条目数据；第三优先级：互联网公开资料/搜索线索。冲突时必须采用上传资料，互联网只能补充缺失信息。"
      : "当前无上传资料正文；互联网公开资料可用于待更新内容，搜索摘要为最低可信度线索，需人工核验。",
    requireSourceVerification: !uploadedText && !hasFinalPublicEvidence,
    profileFirstResearch: {
      attempted: profileFirst.attempted,
      evidenceReady: profileFirst.evidenceReady,
      queryCount: profileFirst.queries.length,
      usablePageCount: profileFirst.usablePageCount
    }
  };
}

async function runCheckpointedStage(checkpoint, stage, run) {
  const restored = checkpoint.restore(stage);
  if (restored?.value !== undefined) return restored.value;
  try {
    const value = await run();
    await checkpoint.save(stage, { value });
    return value;
  } catch (error) {
    await checkpoint.saveFailure(error, { nextStep: stage });
    throw error;
  }
}

function resolveBaseResearchPlan(service, companyName, material, inputText) {
  if (!service?.buildResearchPlan) return material.researchPlan || { gaps: [], queries: [] };
  return service.buildResearchPlan({
    companyName,
    material: { ...material, text: inputText },
    existingEntry: material.existingEntry
  });
}

function resolveCompanyIdentityContext(service, companyName, material) {
  if (!service?.buildIdentityContext) return null;
  return service.buildIdentityContext({
    companyName,
    material,
    existingEntry: material.existingEntry
  });
}

function hasUsablePublicEvidence(pages = [], text = "", minParsedTextLength = 0) {
  return (pages || []).some((page) => String(page.rawText || page.rawMarkdown || "").trim().length >= minParsedTextLength) ||
    String(text || "").trim().length >= minParsedTextLength;
}

function isNoPublicEvidenceOnlyText(text = "", normalizeWikiText, noPublicEvidenceText = "") {
  const value = normalizeWikiText(text || "", { keepParagraphs: true }).trim();
  if (!value) return false;
  const noEvidence = normalizeWikiText(noPublicEvidenceText, { keepParagraphs: true }).trim();
  if (noEvidence && value === noEvidence) return true;
  return /系统已找到候选\s*URL|未获得可直接引用的网页正文|只生成待补充的条目框架/.test(value);
}

function timeCompanyGeneration(operation, label, context, meta, run, appendAuditEvent) {
  return timeOperation({
    appendAuditEvent,
    eventType: "ingest.company_generation.timing",
    operation,
    label,
    context,
    meta,
    run
  });
}

async function safeFetchPublicInfo(activeCrawlerService, companyName, context) {
  try {
    return await activeCrawlerService.fetchCompanyPublicInfo(companyName, context);
  } catch (error) {
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: "公开资料检索失败，继续使用上传资料和已有数据生成草稿。",
      detail: error.message
    });
    return { urls: [], pages: [], text: "", error: error.message };
  }
}

async function reviewCompanyPages(material, context, actor, filterCompanyMaterialSourcePages) {
  return filterCompanyMaterialSourcePages({
    companyName: material.companyName,
    material,
    context: { ...context, actor }
  });
}

async function safeEnrichResearch(researchAgentService, material, context) {
  try {
    return await researchAgentService.enrichCompanyMaterial(material, context);
  } catch (error) {
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: "补充检索失败，继续使用已获得资料生成草稿。",
      detail: error.message
    });
    return { urls: [], pages: [], text: "", plan: { gaps: [], queries: [], error: error.message } };
  }
}

async function safeFetchFinancingRoundSupplement(activeCrawlerService, companyName, text, context) {
  try {
    if (!activeCrawlerService?.fetchCompanyInfoByQueries) return { urls: [], pages: [], text: "" };
    const queries = buildFinancingRoundSupplementQueries(companyName, text, { maxQueries: 3 });
    if (!queries.length) return { urls: [], pages: [], text: "" };
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: `正在按融资轮次补搜「${companyName}」。`,
      detail: queries.map((item) => item.query).join("；")
    });
    return await activeCrawlerService.fetchCompanyInfoByQueries(companyName, queries, {
      ...context,
      queryLimit: queries.length
    });
  } catch (error) {
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: "融资轮次补搜失败，继续使用已获得资料生成草稿。",
      detail: error.message
    });
    return { urls: [], pages: [], text: "", error: error.message };
  }
}

function normalizeProfileFirstResult(result = {}) {
  return {
    attempted: result.attempted === true,
    evidenceReady: result.ok === true && result.evidenceReady === true,
    queries: Array.isArray(result.queries) ? result.queries : [],
    pages: Array.isArray(result.pages) ? result.pages : [],
    urls: Array.isArray(result.urls) ? result.urls : [],
    text: String(result.text || "").trim(),
    usablePageCount: Math.max(0, Number(result.usablePageCount) || 0)
  };
}

function mergePublicInfo(...results) {
  const pages = dedupePublicPages(results.flatMap((result) => result.pages || []));
  return {
    pages,
    urls: Array.from(new Set(results.flatMap((result) => result.urls || []).filter(Boolean))),
    text: results.map((result) => String(result.text || "").trim()).filter(Boolean).join("\n\n")
  };
}

function resolveRequestedCompanyName(material = {}, requestedCompanyName = "") {
  return String(material.companyName || requestedCompanyName || "").trim();
}

function resolvePublicMaterialClassification(material = {}, uploadedText = "") {
  return {
    channel: uploadedText
      ? `${material.channel || "网页上传"} + 互联网自动补全`
      : (material.channel || "互联网自动补全"),
    sourceType: uploadedText
      ? normalizeUploadedSourceType(material)
      : (material.sourceType || "互联网检索资料")
  };
}

function normalizeUploadedSourceType(material = {}) {
  const explicit = String(material.sourceType || "").trim();
  if (explicit === "上传文件") return "上传文件";
  const path = String(material.path || material.originalPath || "").trim();
  if (/^(browser-local|file|feishu-file):\/\//i.test(path) || material.stagedPath || material.dataBase64) return "上传文件";
  return explicit || "员工上传资料";
}

module.exports = { createPublicEnrichmentStep };
