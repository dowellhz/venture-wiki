"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { buildLegalChunks, normalizeExtractedText } = require("./legal-chunk-service.js");
const {
  createLegalFileIndexingPipelineService
} = require("./legal-file-indexing-pipeline-service.js");

function createLegalFileIndexingService({
  store,
  documentExtractionService = null,
  vectorIndexService,
  pipelineCheckpointStore = null,
  embeddingModelRevision = "legal-embedding-unconfigured"
} = {}) {
  async function indexUploadedFile(file, input = {}) {
    if (hasDurableCheckpointStore(pipelineCheckpointStore)) {
      return indexUploadedFileDurably(file, input);
    }
    try {
      if (input.dataBase64 && store.saveOriginalFile) {
        const saved = await store.saveOriginalFile(file.id, {
          filename: file.filename || file.name,
          dataBase64: input.dataBase64
        });
        file = await store.updateFile(file.id, { originalPath: saved.originalPath, size: saved.size }) || file;
      }
      const extraction = await extractLegalFile(file, input);
      if (!extraction.ok) return markFileFailed(file, extraction.error || "文件解析失败", extraction);
      const text = normalizeExtractedText(extraction.text || extraction.markdown || "");
      const extractedPath = store.saveExtractedText ? await store.saveExtractedText(file.id, text) : "";
      const vectorIndex = await vectorIndexService.embedChunks(buildLegalChunks({ file, text }));
      await store.replaceChunks?.(file.id, vectorIndex.chunks || []);
      file = await store.updateFile(file.id, {
        status: "indexed",
        indexingStatus: "indexed",
        locatorMode: "line-range",
        extractedPath,
        extractedText: text,
        error: ""
      }) || file;
      return { file, chunks: vectorIndex.chunks || [], extraction, vectorIndex: vectorIndex.trace || null };
    } catch (error) {
      return markFileFailed(file, error.message || String(error), Result.fail(error.message || String(error)));
    }
  }

  async function indexUploadedFileDurably(initialFile, input = {}) {
    let file = initialFile;
    let extraction = null;
    let vectorIndex = null;
    const inputRevision = buildPipelineInputRevision({
      fileId: file.id,
      filename: file.filename || file.name,
      contentType: file.contentType
    });
    const resolvedEmbeddingRevision = resolveEmbeddingRevision(vectorIndexService, embeddingModelRevision);
    const pipeline = createLegalFileIndexingPipelineService({
      checkpointStore: pipelineCheckpointStore,
      fileId: file.id,
      inputRevision,
      modelRevision: resolvedEmbeddingRevision,
      retainOriginal: async () => {
        if (input.dataBase64 && store.saveOriginalFile && !file.originalPath) {
          const saved = await store.saveOriginalFile(file.id, {
            filename: file.filename || file.name,
            dataBase64: input.dataBase64
          });
          file = await store.updateFile(file.id, {
            originalPath: saved.originalPath,
            size: saved.size,
            status: "processing",
            indexingStatus: "processing"
          }) || file;
        }
        return compactOriginal(file);
      },
      extractContent: async () => {
        const retained = file.extractedPath ? await store.readFileContent?.(file.id) : null;
        const retainedText = normalizeExtractedText(retained?.text || "");
        if (retainedText.trim()) return {
          extractedPath: file.extractedPath,
          engine: "retained",
          chars: retainedText.length,
          sha256: createHash("sha256").update(retainedText).digest("hex")
        };
        extraction = await extractLegalFile(file, input);
        if (!extraction.ok) throw new Error(extraction.error || "文件解析失败");
        const text = normalizeExtractedText(extraction.text || extraction.markdown || "");
        if (!text.trim()) throw new Error("文件解析结果为空");
        const extractedPath = store.saveExtractedText
          ? await store.saveExtractedText(file.id, text)
          : file.extractedPath || "";
        file = await store.updateFile(file.id, {
          status: "processing",
          indexingStatus: "processing",
          extractedPath,
          extractedText: text,
          error: ""
        }) || file;
        return {
          extractedPath,
          engine: String(extraction.engine || ""),
          chars: text.length,
          sha256: createHash("sha256").update(text).digest("hex")
        };
      },
      persistIndex: async ({ checkpoint }) => {
        const indexRevision = String(checkpoint?.stageRevisions?.["index-persisted"] || "");
        if (indexRevision && file.indexRevision === indexRevision) {
          const retainedChunks = await store.listChunks?.({ fileId: file.id }) || [];
          return { chunkCount: retainedChunks.length, embeddingModelRevision: resolvedEmbeddingRevision };
        }
        const content = await store.readFileContent?.(file.id);
        const text = normalizeExtractedText(content?.text || file.extractedText || "");
        if (!text.trim()) throw new Error("已解析正文不可用，无法建立索引");
        vectorIndex = await vectorIndexService.embedChunks(buildLegalChunks({ file, text }));
        const chunks = vectorIndex.chunks || [];
        await store.replaceChunks?.(file.id, chunks, { indexRevision });
        file = { ...file, indexRevision };
        return { chunkCount: chunks.length, embeddingModelRevision: resolvedEmbeddingRevision };
      },
      completeIndex: async () => {
        file = await store.updateFile(file.id, {
          status: "indexed",
          indexingStatus: "indexed",
          locatorMode: "line-range",
          error: ""
        }) || file;
        return { fileId: file.id, status: "indexed", indexedAt: file.updatedAt || "" };
      }
    });
    const result = await pipeline.run({
      actor: input.actor || "legal-file-indexer",
      manualRetry: Boolean(input.manualRetry)
    });
    if (!result.ok) {
      const failed = await markFileFailed(file, result.error || "文件索引失败", extraction);
      return { ...failed, pipeline: result, retained: true };
    }
    const chunks = await store.listChunks?.({ fileId: file.id }) || vectorIndex?.chunks || [];
    return {
      file,
      chunks,
      extraction,
      vectorIndex: vectorIndex?.trace || null,
      pipeline: { taskId: result.taskId, resumed: result.resumed, checkpoint: result.checkpoint }
    };
  }

  async function markFileFailed(file, error, extraction = null) {
    const nextFile = await store.updateFile(file.id, {
      status: "failed",
      indexingStatus: "failed",
      error
    }) || file;
    return { file: nextFile, extraction };
  }

  async function extractLegalFile(file, input = {}) {
    const payload = {
      filename: file.filename || file.name,
      mime: file.contentType,
      dataBase64: input.dataBase64 || "",
      stagedPath: input.stagedPath || file.originalPath || ""
    };
    if (documentExtractionService?.extractFile) return documentExtractionService.extractFile(payload);
    const original = !input.dataBase64 && store.readOriginalFile
      ? await store.readOriginalFile(file.id)
      : null;
    const buffer = input.dataBase64
      ? Buffer.from(String(input.dataBase64), "base64")
      : Buffer.from(original?.buffer || "");
    const text = input.text || buffer.toString("utf8");
    if (!text.trim()) return Result.fail("缺少文件内容");
    return Result.ok({ filename: payload.filename, engine: "legal-plain-text", text, markdown: text });
  }

  return { indexUploadedFile };
}

function hasDurableCheckpointStore(store) {
  return ["readPipelineCheckpoint", "claimPipelineCheckpoint", "writePipelineCheckpoint",
    "renewPipelineCheckpoint", "releasePipelineCheckpoint"].every((method) => typeof store?.[method] === "function");
}

function compactOriginal(file = {}) {
  return {
    fileId: String(file.id || ""),
    originalPath: String(file.originalPath || ""),
    size: Number(file.size || 0)
  };
}

function resolveEmbeddingRevision(vectorIndexService, fallback) {
  const identity = vectorIndexService?.resolveEmbeddingIdentity?.();
  return identity && typeof identity === "object"
    ? buildPipelineInputRevision(identity)
    : String(identity || fallback || "legal-embedding-unconfigured");
}

module.exports = {
  createLegalFileIndexingService
};
