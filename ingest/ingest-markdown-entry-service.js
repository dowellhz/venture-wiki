const { resolveMarkdownGenerationCheckpoint } = require("./markdown-generation-checkpoint.js");
const { Pipeline } = require("../shared/pipeline.js");
const { recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { createDerivedArtifactDescriptor } = require("../shared/derived-artifact-model.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { buildSourceRecord, buildDraftRecord } = require("../ingest-pipeline/source-draft-builder.js");
const { buildMarkdownEntrySections, isPolishedMarkdownTooShort } = require("../shared/markdown-entry-sections.js");
const {
  emitDraftFieldUpdateEvents,
  findDuplicateSource,
  normalizeEntryTypeOption
} = require("./ingest-utils.js");

function createIngestMarkdownEntryService({
  createRepository,
  archiveIndexStep,
  approveGeneratedDraft,
  retainGeneratedResults = null,
  modelAnalysisService = null,
  audit,
  eventBus = null,
  id,
  now,
  inferTitle,
  throwIfAborted,
  normalizer
}) {
  const {
    normalizeWikiText,
    summarize,
    cleanText
  } = normalizer;
  const summarizeMarkdownEntry = createMarkdownSummarizer(modelAnalysisService);
  const emitDraftCreatedEvent = createDraftCreatedEmitter(eventBus);

  async function ingestMarkdownEntry(state, material, options, context = {}, resume = {}) {
    throwIfAborted(context.signal);
    const repo = createRepository(state);
    const type = normalizeEntryTypeOption(options.entryType);
    const inputRevision = markdownDraftInputRevision(material, options);
    const materialCheckpoint = resume.checkpointManager?.getMaterial(resume.checkpointKey) || {};
    const saved = materialCheckpoint.markdownDraft;
    const partial = materialCheckpoint.markdownGeneration;
    if (partial && (partial.version !== 1 || partial.inputRevision !== inputRevision || !["parsed", "polished", "summarized"].includes(partial.stage)
      || !partial.result?.source?.id || !partial.result?.draft?.id || !partial.result?.pipelineItem?.id)) {
      throw Object.assign(new Error("Markdown 阶段回执与当前输入不兼容，已保留原产物"), { code: "INGEST_MARKDOWN_CHECKPOINT_CONFLICT" });
    }
    const previous = saved || partial;
    if (saved && (saved.version !== 1 || saved.inputRevision !== inputRevision || !saved.result?.source?.id || !saved.result?.draft?.id || !saved.result?.pipelineItem?.id)) {
      throw Object.assign(new Error("Markdown 草稿回执与当前输入不兼容，已保留原产物"), { code: "INGEST_MARKDOWN_CHECKPOINT_CONFLICT" });
    }
    const duplicate = findDuplicateSource(state, material, type);
    if (duplicate && previous && duplicate.id !== previous.result.source.id) {
      throw Object.assign(new Error("Markdown 恢复来源与已有来源不一致，已保留原草稿"), { code: "INGEST_MARKDOWN_SOURCE_CONFLICT" });
    }
    if (duplicate && !previous) {
      await audit.record("source.duplicate.skip", {
        actor: options.uploader || "入库任务",
        title: material.title || "未命名资料",
        duplicateSourceId: duplicate.id,
        sourceFingerprint: duplicate.sourceFingerprint || ""
      });
      return { duplicateSource: duplicate, skipped: true };
    }
    const revisions = generationRevisions(material, context);
    const compatible = resolveMarkdownGenerationCheckpoint({ saved, partial, revisions });
    const generated = compatible.complete ? structuredClone(compatible.complete.result)
      : await generateMarkdownDraft(repo, material, options, context, type, resume, inputRevision, compatible.partial, revisions);
    await retainGeneratedResults?.([generated], options);
    if (!compatible.complete) await resume.checkpointManager?.patchMaterial(resume.checkpointKey, { markdownDraft: { version: 1, inputRevision, revisions, result: generated } });
    throwIfAborted(context.signal);
    const { source, draft, title, cleanedText, pipelineItem } = generated;
    context.reportProgress?.({
      stage: "archive-vector",
      stageIndex: 3,
      message: `Markdown 条目已生成，正在归档并写入向量索引。`,
      detail: `条目：${draft.title}；类型：${draft.type}`,
      sourceId: source.id
    });
    const archiveResult = await archiveIndexStep.archiveAndIndexMaterial({ source, material, companyName: title, cleanedText, resume, context });
    await retainGeneratedResults?.([{ source, draft }], options);
    throwIfAborted(context.signal);
    emitDraftFieldUpdateEvents(state, draft, context);
    repo.addSource(source);
    repo.addDraft(draft);
    repo.addPipelineItem(pipelineItem);
    await emitDraftCreatedEvent({ draft, source, pipelineItem, material, options });
    const autoApproval = await approveGeneratedDraft(state, draft, options, context);
    const draftPreserved = options.autoApprove === false && !autoApproval;
    context.reportProgress?.({
      stage: "publish",
      stageIndex: 3,
      status: autoApproval?.ok ? "success" : (draftPreserved ? "warn" : "failed"),
      entryId: autoApproval?.entryId || "",
      entryTitle: autoApproval?.entryTitle || draft.title,
      message: autoApproval?.ok
        ? `「${draft.title}」已自动发布。`
        : (draftPreserved
            ? `「${draft.title}」已保留为可见草稿。`
            : `「${draft.title}」自动发布未完成。`),
      detail: autoApproval?.ok
        ? `条目 ID：${autoApproval.entryId || ""}`
        : (draftPreserved
            ? "报告正文已保存；证据或结构提示不会导致内容丢失，可自动修复后重试发布。"
            : (autoApproval?.error || "发布结果未知"))
    });
    return { source, draft, pipelineItem, autoApproval, vectorIndexJobs: collectVectorIndexJobs(archiveResult) };
  }

  async function generateMarkdownDraft(repo, material, options, context, type, resume, inputRevision, saved, revisions) {
    const rawMarkdown = normalizeWikiText(material.text || "", { keepParagraphs: true });
    if (!rawMarkdown) throw new Error(`未从「${material.title || "上传资料"}」解析出正文，不能只用文件名生成${type}条目。`);
    if (saved) await retainGeneratedResults?.([structuredClone(saved.result)], options);
    if (saved?.result.source.modelCallWarnings) recordModelCallWarnings(context, saved.result.source.modelCallWarnings);
    const build = (markdown, summary, previous) => buildMarkdownDraft(repo, material, options, context, type, { markdown, rawMarkdown, summary, previous });
    const steps = [
      { name: "parsed", run: async () => build(rawMarkdown, summarize(rawMarkdown)) },
      { name: "polished", run: async previous => {
        const markdown = shouldPreserveUploadedMarkdown(material) ? rawMarkdown : await polishMarkdownEntry(type, rawMarkdown, material, options, context);
        return build(markdown, summarize(markdown), previous);
      } },
      { name: "summarized", run: async previous => {
        const markdown = previous.draft.companyIntro;
        const summary = await summarizeMarkdownEntry(type, markdown, { ...material, title: previous.title }, context) || summarize(markdown);
        return build(markdown, summary, previous);
      } }
    ];
    const completedIndex = steps.findIndex(step => step.name === saved?.stage);
    const result = await new Pipeline(steps.map((step, index) => ({ name: step.name, process: async current => {
      if (index <= completedIndex) return current;
      throwIfAborted(context.signal);
      assertGenerationRevisions(material, context, revisions, step.name);
      const generated = await step.run(current.generated);
      if (step.name !== "summarized") {
        generated.draft.generationState = { status: "incomplete", stage: step.name === "parsed" ? "markdown-polish" : "markdown-summary" };
        generated.pipelineItem.stepsDone = step.name === "parsed" ? 2 : 3;
      }
      await retainGeneratedResults?.([generated], options);
      assertGenerationRevisions(material, context, revisions, step.name);
      await resume.checkpointManager?.patchMaterial(resume.checkpointKey, { markdownGeneration: { version: 1, inputRevision, revisions, stage: step.name, result: generated } });
      throwIfAborted(context.signal);
      return { generated };
    } }))).execute({ generated: saved ? structuredClone(saved.result) : null });
    return result.generated;
  }

  function generationRevisions(material, context) {
    const revisions = modelAnalysisService?.getMarkdownGenerationRevisions?.(context) || {
      polish: modelAnalysisService?.polishMarkdownEntry ? "" : "disabled",
      summary: modelAnalysisService?.summarizeMarkdownEntry ? "" : "disabled"
    };
    return { ...revisions, ...(shouldPreserveUploadedMarkdown(material) ? { polish: "preserve-uploaded-markdown-v1" } : {}) };
  }

  function assertGenerationRevisions(material, context, expected, stage) {
    if (stage === "parsed") return;
    const actual = generationRevisions(material, context);
    if (actual.polish !== expected.polish || (stage === "summarized" && actual.summary !== expected.summary)) {
      throw Object.assign(new Error("Markdown 模型配置在阶段执行期间变化，保留当前草稿后重试"), { code: "MARKDOWN_GENERATION_REVISION_CHANGED" });
    }
  }

  function buildMarkdownDraft(repo, material, options, context, type, { markdown, rawMarkdown, summary, previous }) {
    const sourceId = previous?.source.id || id("src");
    const createdAt = previous?.createdAt || now();
    const title = normalizeWikiText(options.entryName || inferTitle(markdown, material.title, type, repo.draftCount?.() || 0), { singleLine: true }) || `${type}资料`;
    const cleanedText = shouldPreserveUploadedMarkdown(material)
      ? markdown
      : cleanText(markdown || title);
    const source = buildSourceRecord({
      sourceId,
      material: { ...material, sourceType: material.sourceType || options.sourceType || "员工上传资料" },
      options,
      analysis: { engine: markdown === rawMarkdown ? "markdown" : "deepseek-markdown-polish" },
      summary,
      cleanedText,
      createdAt
    });
    const sections = buildMarkdownEntrySections(type, markdown, summary, material.researchPlan?.sections);
    const draft = buildDraftRecord({
      draftId: previous?.draft.id || id("draft"),
      title,
      type,
      summary,
      companyIntro: markdown,
      companyIntroData: {},
      sections,
      material,
      options,
      specifiedCompany: false,
      sourceId,
      analysis: { engine: markdown === rawMarkdown ? "markdown" : "deepseek-markdown-polish", confidence: "0.95", companyIntroData: {} },
      createdAt
    });
    if (context.modelCallWarnings?.length) {
      source.modelCallWarnings = structuredClone(context.modelCallWarnings);
      draft.modelCallWarnings = structuredClone(context.modelCallWarnings);
    }
    draft.tags = Array.from(new Set([type, material.channel || options.channel, "原文入库"]));
    draft.confidence = "原文入库";
    const pipelineItem = { id: previous?.pipelineItem.id || id("pipe"), title: material.title, channel: material.channel || options.channel, status: "待更新", stepsDone: 5, createdAt };
    return { source, draft, title, cleanedText, createdAt, pipelineItem };
  }

  async function polishMarkdownEntry(type, markdown, material, options, context = {}) {
    if (!modelAnalysisService?.polishMarkdownEntry) return markdown;
    context.reportProgress?.({
      stage: "markdown-polish",
      stageIndex: 2,
      message: `正在用 AI 整理「${material.title || "未命名资料"}」为${type}文章。`,
      detail: `原始正文长度：${markdown.length}`
    });
    try {
      const polished = await modelAnalysisService.polishMarkdownEntry({
        type,
        title: options.entryName || material.title || `${type}资料`,
        markdown,
        material
      }, context);
      const normalizedPolished = normalizeWikiText(polished || "", { keepParagraphs: true });
      if (isPolishedMarkdownTooShort(markdown, normalizedPolished)) {
        await audit.record("model.markdown_polish.rejected", {
          actor: "系统",
          file: material.title || "",
          type,
          reason: "AI 排版结果疑似摘要化，已保留原始解析正文",
          originalLength: markdown.length,
          polishedLength: normalizedPolished.length
        });
        return markdown;
      }
      return normalizedPolished || markdown;
    } catch (error) {
      if (error.code === "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" || context.signal?.aborted) throw error;
      await audit.record("model.markdown_polish.fallback", {
        actor: "系统",
        file: material.title || "",
        type,
        reason: error.message
      });
      context.reportProgress?.({
        stage: "markdown-polish-fallback",
        stageIndex: 2,
        message: `AI 整理失败，保留解析出的 Markdown 正文。`,
        detail: error.message
      });
      return markdown;
    }
  }

  return {
    ingestMarkdownEntry,
    polishMarkdownEntry,
    summarizeMarkdownEntry
  };
}

function createMarkdownSummarizer(modelAnalysisService) {
  return async (type, markdown, material, context = {}) => {
    if (!modelAnalysisService?.summarizeMarkdownEntry) return "";
    context.reportProgress?.({
      stage: "markdown-summary",
      stageIndex: 2,
      message: `正在根据「${material.title || "未命名资料"}」正文生成摘要。`,
      detail: `正文长度：${String(markdown || "").length}`
    });
    return modelAnalysisService.summarizeMarkdownEntry({
      type,
      title: material.title || `${type}资料`,
      markdown,
      material
    }, context);
  };
}

function createDraftCreatedEmitter(eventBus) {
  return async ({ draft, source, pipelineItem, material, options }) => {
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
  };
}

function markdownDraftInputRevision(material, options) {
  const fields = ["entryType", "entryName", "sourceType", "uploader", "channel", "tags", "origin", "jobOrigin", "publishPolicy"];
  return createDerivedArtifactDescriptor({ artifactType: "markdown-ingest-draft", transformKey: "markdown-entry-generation", transformVersion: 1,
    dependencies: { material, options: Object.fromEntries(fields.map(key => [key, options[key] ?? null])) } }).revision;
}

function shouldPreserveUploadedMarkdown(material = {}) {
  return /\.(md|markdown)$/i.test(String(material.title || material.filename || "")) ||
    /markdown/i.test(String(material.mime || ""));
}

function collectVectorIndexJobs(archiveResult = {}) {
  return archiveResult?.vectorIndexJob ? [archiveResult.vectorIndexJob] : [];
}

module.exports = {
  createIngestMarkdownEntryService,
  shouldPreserveUploadedMarkdown,
  collectVectorIndexJobs
};
