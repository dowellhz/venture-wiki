const { Result } = require("../shared/result.js");
const { buildTraceDraftSnapshot } = require("./entry-workflow-trace-snapshot.js");
const { mergeSupplementedRegenerationDraftData } = require("./entry-regeneration-draft-merge.js");
const {
  constrainRegenerationDraftData,
  resolveTargetSections
} = require("./entry-targeted-regeneration-merge.js");

function createEntryRegenerationCommand({
  readRegenerationState,
  wikiRepository,
  mergeClientRegenerateSources,
  normalizeRegenerateSource,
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
  approveDraft,
  buildAndAuditRegenerationCompare,
  clonePlainObject
}) {
  async function regenerateEntryDraft(payload, context = {}) {
    const state = await readRegenerationState(payload);
    const repo = wikiRepository(state);
    const entry = repo.findEntryById(payload.entryId);
    if (!entry) return Result.fail("Entry not found", { state });
    const previousEntrySnapshot = clonePlainObject(entry);
    mergeClientRegenerateSources(state, entry, payload.clientSources);
    const existingSources = repo.getEntrySources(entry)
      .filter((source) => source.type !== "当前正文")
      .map(normalizeRegenerateSource);
    context.reportProgress?.({
      stage: "prepare",
      stageIndex: 0,
      message: `正在读取「${entry.title}」已有来源和新增补充资料。`
    });
    await resolvePendingUploadedSources(existingSources, entry, context, state);
    await hydrateManualUrlSources(existingSources, entry, context);
    await hydrateArchivedUploadedText(existingSources);
    await filterRegenerationSourcePages({
      entry,
      sources: existingSources,
      context: { ...context, actor: payload.actor || "自动更新" }
    });
    context.reportProgress?.({
      stage: "analyze",
      stageIndex: 2,
      message: "补充文件已处理，正在合并上传资料、当前正文和网页来源并交给 DeepSeek 整理草稿。"
    });
    const currentContentSource = currentEntrySourceBuilder(entry, { id, now, cleanText });
    const sources = sortSourcesByTrustPriority([...existingSources, currentContentSource]);
    const materialText = buildRegenerationMaterialText(sources, { cleanText, isUsableSourcePage });
    const qaExtractionEvidence = await buildQaExtractionEvidence({ entry, sources, qaService, normalizeWikiText, appendAuditEvent });
    const enrichedMaterialText = [materialText, qaExtractionEvidence].filter(Boolean).join("\n\n");
    if (!enrichedMaterialText.trim()) return Result.fail("该条目没有可用于重新生成的来源", { state });
    let material = buildRegenerationMaterial({
      entry,
      sources,
      text: enrichedMaterialText
    });
    const type = entry.type;
    const analysisContext = buildRegenerationAnalysisContext(context, payload);
    let workingSources = sources;
    let workingMaterialText = enrichedMaterialText;
    let analysis = await modelAnalysisService.analyzeMaterial(material, analysisContext);
    let analysisDraftData = buildRegenerationDraftData({ entry, type, analysis, materialText: workingMaterialText, sources: workingSources });
    await traceApprovalSectionState("regeneration-analysis-draft-initial", {
      draft: buildTraceDraftSnapshot(entry, type, analysisDraftData),
      actor: payload.actor || "当前用户",
      appendAuditEvent
    });
    const supplemental = await maybeSupplementLowQualityFields({
      entry,
      draftData: analysisDraftData,
      material,
      sources: workingSources,
      context: {
        ...context,
        remediationAttempt: payload.remediationAttempt || 1,
        remediationPlan: payload.remediationPlan || null,
        targetFields: payload.targetFields || []
      },
      state
    });
    if (supplemental.source) {
      workingSources = sortSourcesByTrustPriority([...workingSources, supplemental.source]);
      await filterRegenerationSourcePages({
        entry,
        sources: workingSources,
        context: { ...context, actor: payload.actor || "自动更新" }
      });
      workingMaterialText = [
        buildRegenerationMaterialText(workingSources, { cleanText, isUsableSourcePage }),
        qaExtractionEvidence,
        "字段质量不足后触发的补充检索资料已通过主体审校。"
      ].filter(Boolean).join("\n\n");
      material = updateRegenerationMaterialSources(material, {
        sources: workingSources,
        text: workingMaterialText,
        fieldSupplementalSearch: supplemental.plan
      });
      analysis = await modelAnalysisService.analyzeMaterial(material, analysisContext);
      analysisDraftData = mergeSupplementedRegenerationDraftData(
        analysisDraftData,
        buildRegenerationDraftData({ entry, type, analysis, materialText: workingMaterialText, sources: workingSources })
      );
      await traceApprovalSectionState("regeneration-analysis-draft-supplemented", {
        draft: buildTraceDraftSnapshot(entry, type, analysisDraftData),
        actor: payload.actor || "当前用户",
        appendAuditEvent
      });
    }
    analysisDraftData = constrainRegenerationDraftData({
      entry,
      draftData: analysisDraftData,
      targetSections: resolveTargetSections(payload)
    });
    context.reportProgress?.({
      stage: "write",
      stageIndex: 3,
      message: "DeepSeek 已返回结果，正在写入更新队列。"
    });
    const { draft, pipelineItem } = await queueRegenerationDraft({
      state,
      repo,
      entry,
      type,
      analysis,
      analysisDraftData,
      material,
      workingSources,
      currentContentSource,
      supplemental,
      payload,
      context,
      qaExtractionEvidence
    });
    const repositoryAutoApproval = shouldUseRepositoryAutoApproval({ state, payload, approveDraft });
    let approval = null;
    if (!repositoryAutoApproval) {
      const autoApproval = await maybeAutoApproveRegenerationDraft({
        state,
        entry,
        draft,
        workingSources,
        payload
      });
      if (autoApproval.blocked) return autoApproval.blocked;
      approval = autoApproval.approval;
    }
    const persisted = await persistRegenerationState({
      state,
      payload,
      originalEntryId: entry.id,
      draft,
      workingSources,
      pipelineItem,
      entrySourceIdsForDraftQueue: entry.sourceIds || [],
      autoApprove: repositoryAutoApproval ? false : payload.autoApprove !== false,
      approval,
      previousEntrySnapshot
    });
    if (persisted?.ok === false) return persisted;
    if (repositoryAutoApproval) {
      approval = await approveDraft({
        ...payload,
        draftId: draft.id,
        reviewer: payload.actor || "自动更新",
        autoApproved: true
      });
      if (!approval?.ok) {
        return {
          ...approval,
          ok: false,
          state: approval?.state || persisted.state,
          draftId: draft.id,
          entryId: entry.id,
          autoApproved: false,
          contentRetained: true
        };
      }
      persisted.state = approval.state || persisted.state;
      persisted.entryId = approval.entryId || entry.id;
      persisted.autoApproved = true;
    }
    const { entryId, compareReport } = await buildAndAuditRegenerationCompare({
      persisted,
      approval,
      originalEntry: entry,
      previousEntrySnapshot,
      draft,
      payload,
      generationState: analysis.generationState || {},
      supplemental
    });
    return {
      ok: true,
      state: persisted.state,
      draftId: draft.id,
      entryId,
      autoApproved: persisted.autoApproved,
      ...(approval?.publicationVersion ? { publicationVersion: approval.publicationVersion } : {}),
      compareReport
    };
  }

  return { regenerateEntryDraft };
}

function buildRegenerationAnalysisContext(context = {}, payload = {}) {
  const analysisTargetSections = resolveTargetSections(payload);
  if (!analysisTargetSections.length) return context;
  return {
    ...context,
    restrictAnalysisToTargetFields: true,
    analysisTargetSections
  };
}

function shouldUseRepositoryAutoApproval({ state = {}, payload = {}, approveDraft } = {}) {
  return Boolean(
    state.__repositoryBackedRegeneration
    && payload.autoApprove !== false
    && typeof approveDraft === "function"
  );
}

module.exports = {
  buildRegenerationAnalysisContext,
  createEntryRegenerationCommand,
  shouldUseRepositoryAutoApproval
};
