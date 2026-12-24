"use strict";

const { extractRegenerationSource } = require("./regeneration-source-extraction-checkpoint.js");
const { shortenExtractionError } = require("../../shared/file-extraction-error.js");
const { createArchiveIndexStep } = require("../../ingest-pipeline/archive-index-step.js");
const { createIngestCheckpointManager } = require("../../ingest-pipeline/ingest-checkpoint.js");
const { enqueueMaterialVectorIndexJob } = require("../../workflow-runtime/public.js");
const { createEntryManualUrlHydrationService } = require("./regeneration-manual-url-hydration-service.js");

function createEntryRegenerationSourceHydrationService({
  documentExtractionService = null,
  materialArchive = null,
  workflowRepository = null,
  stateWriter = null,
  writeState = null,
  crawlerService = null,
  minParsedTextLength,
  now,
  cleanText,
  normalizeWikiText,
  normalizeRegenerateSource,
  hasPendingUploadedFile,
  firstSourceUrl,
  summarizeSourceText,
  selectUsableSourceText,
  detectCompanyMismatch,
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {},
  sourceProcessingService = null
} = {}) {
  const archiveIndexStep = createArchiveIndexStep({ materialArchive, enqueuePersistedJob, appendAuditEvent,
    shouldSkipVectorIndex: () => false });
  const persistence = stateWriter || (writeState ? { write: writeState } : null);
  const { hydrateManualUrlSources } = createEntryManualUrlHydrationService({
    crawlerService,
    minParsedTextLength,
    now,
    firstSourceUrl,
    summarizeSourceText,
    selectUsableSourceText,
    appendAuditEvent,
    sourceProcessingService
  });
  function mergeClientRegenerateSources(state, entry, clientSources = []) {
    if (!Array.isArray(clientSources) || !clientSources.length || !entry) return;
    const allowed = clientSources
      .filter((source) => source?.id)
      .filter((source) => source.channel === "人工添加 URL" || source.channel === "人工添加文件" || source.pendingExtraction || source.sourcePriority === "upload-first")
      .map((source) => normalizeRegenerateSource({
        ...source,
        usedBy: Array.from(new Set([...(source.usedBy || []), entry.id]))
      }));
    for (const source of allowed) {
      const index = (state.sources || []).findIndex((item) => item.id === source.id);
      if (index >= 0) state.sources[index] = normalizeRegenerateSource({ ...state.sources[index], ...source });
      else state.sources.unshift(source);
    }
    entry.sourceIds = Array.from(new Set([...(entry.sourceIds || []), ...allowed.map((source) => source.id)]));
  }

  async function resolvePendingUploadedSources(sources, entry, context = {}, state = null) {
    const pendingSources = sources.filter(hasPendingUploadedFile);
    if (!pendingSources.length) return;
    if (!documentExtractionService?.extractFile) {
      throw new Error("后端文件解析服务未启用，不能处理补充文件。");
    }
    const checkpointManager = typeof context.checkpoint === "function" ? createIngestCheckpointManager(context) : null;
    for (const [index, source] of pendingSources.entries()) {
      context.reportProgress?.({
        stage: "extract",
        stageIndex: 0,
        message: `正在后台解析补充文件 ${index + 1}/${pendingSources.length}：「${source.title || source.uploadedFile?.name || "未命名文件"}」。`
      });
      const uploadedFile = source.uploadedFile || {};
      try {
        const extracted = await extractRegenerationSource({ documentExtractionService, sourceId: source.id, context, payload: {
          filename: uploadedFile.name || source.title || "upload",
          mime: uploadedFile.mime || uploadedFile.type || "",
          size: uploadedFile.size || source.size || 0,
          dataBase64: uploadedFile.dataBase64,
          stagedPath: uploadedFile.stagedPath || source.stagedPath || ""
        } });
        if (!extracted.ok) {
          if (extracted.partialExtraction?.pages?.length) source.extractionProgress = extracted.partialExtraction;
          throw Object.assign(new Error(extracted.error || "文件解析失败"), { code: extracted.code });
        }
        const markdown = normalizeWikiText(extracted.markdown || extracted.text || "", { keepParagraphs: true });
        if (!markdown.trim()) throw new Error("文件解析后没有可用正文");
        const mismatch = detectCompanyMismatch(markdown, entry);
        if (mismatch) {
          const mismatchError = new Error(mismatch);
          mismatchError.name = "CompanyMismatchError";
          throw mismatchError;
        }
        source.parsedText = markdown;
        delete source.extractionProgress;
        source.extractedMarkdown = markdown;
        source.summary = cleanText(markdown).slice(0, 180);
        if (extracted.checkpointWarning) source.extractionWarnings = [extracted.checkpointWarning];
        source.extractionEngine = extracted.engine || source.extractionEngine || "server-extract";
        source.assets = Array.isArray(extracted.assets) ? extracted.assets : [];
        source.pendingExtraction = false;
        source.requireSourceVerification = false;
        source.verified = "后台已解析，待重新生成更新";
        source.uploadedFile = {
          ...uploadedFile,
          text: markdown,
          markdown,
          extractionEngine: source.extractionEngine,
          stagedPath: extracted.stagedPath || uploadedFile.stagedPath || source.stagedPath || "",
          dataBase64: ""
        };
        source.stagedPath = source.uploadedFile.stagedPath;

      } catch (error) {
        if (context.signal?.aborted || error.name === "AbortError") throw error;
        if (error.code === "DOCUMENT_EXTRACTION_RESTORE_UNCONFIRMED") throw error;
        if (error?.name === "CompanyMismatchError") {
          source.verified = "文件公司不匹配";
          source.pendingExtraction = false;
          source.requireSourceVerification = true;
          source.summary = error.message;
          source.uploadedFile = {
            ...uploadedFile,
            dataBase64: ""
          };
          await persistRegenerationHydratedSource(source, state);
          throw new Error(error.message);
        }
        source.verified = "后台解析失败";
        source.pendingExtraction = true;
        source.requireSourceVerification = true;
        source.summary = `文件解析失败：${shortenExtractionError(error.message)}`;
        await persistRegenerationHydratedSource(source, state);
        throw new Error(`读取文件失败：${source.title || uploadedFile.name || "上传文件"}：${shortenExtractionError(error.message)}`);
      }
      await archiveAndIndexEntrySource(source, entry, context, checkpointManager);
    }
  }

  async function persistRegenerationHydratedSource(source, state = null) {
    if (!source) return;
    if (state?.__repositoryBackedRegeneration && workflowRepository?.sources?.upsert) {
      await workflowRepository.sources.upsert(source);
      return;
    }
    if (state) await persistence.write(state);
  }

  async function archiveAndIndexEntrySource(source, entry, context, checkpointManager) {
    if (!materialArchive?.archiveMaterial) return;
    const material = {
      title: source.title,
      text: source.parsedText || source.extractedMarkdown || "",
      assets: source.assets || [],
      publicPages: source.publicPages || [],
      path: source.path,
      originalPath: source.originalPath,
      sourcePriority: source.sourcePriority || "upload-first"
    };
    const cleanedText = cleanText(material.text);
    const resume = checkpointManager ? { checkpointManager, checkpointKey: `regeneration-archive:${entry.id}:${source.id}` } : {};
    const result = await archiveIndexStep.archiveAndIndexMaterial({ source, material, companyName: entry.title, cleanedText, context, resume });
    if (!result.ok) {
      source.archiveError = result.error || "资料归档未完成";
      return;
    }
    if (result.vectorIndexJob) {
      try {
        const queued = await enqueueMaterialVectorIndexJob(result.vectorIndexJob, { enqueuePersistedJob, appendAuditEvent });
        if (queued?.ok === false) source.archiveError = queued.error || "向量索引入队未确认";
      } catch (error) { source.archiveError = error.message || String(error); }
    }
  }

  return {
    mergeClientRegenerateSources,
    resolvePendingUploadedSources,
    hydrateManualUrlSources
  };
}

module.exports = {
  createEntryRegenerationSourceHydrationService
};
