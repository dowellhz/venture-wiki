"use strict";

const { Result } = require("../shared/result.js");
const { createLegalCitationService } = require("./legal-citation-service.js");
const { createLegalAnswerService } = require("./legal-answer-service.js");
const { createLegalRetrievalService, expandAdjacentHits, retrieveChunks } = require("./legal-retrieval-service.js");
const { createLegalQueryRewriteService } = require("./legal-query-rewrite-service.js");
const { createLegalVectorIndexService } = require("./legal-vector-index-service.js");
const { createLegalWebEvidenceService } = require("./legal-web-evidence-service.js");
const { exportLegalQaMessagePdf } = require("./legal-qa-export-service.js");
const { buildLegalChunks, normalizeLegalJurisdiction } = require("./legal-chunk-service.js");
const { sortLegalCollections } = require("./legal-collection-sorter.js");
const { getLegalSession, clearLegalSessionMessages } = require("./legal-session-message-service.js");
const { createLegalFileIndexingService } = require("./legal-file-indexing-service.js");
const { createLegalVectorMaintenanceService } = require("./legal-vector-maintenance-service.js");
const { createLegalFileReadService } = require("./legal-file-read-service.js");
const {
  normalizeLegalCollectionVisibility,
  canManageLegalCollection
} = require("./legal-collection-access.js");

async function answerLegalSession(deps, session, question, context = {}, options = {}) {
  const { store, queryRewriteService, retrievalService, vectorMaintenanceService, webEvidenceService, answerService } = deps;
  const answerMode = normalizeAnswerMode(options.answerMode);
  const files = await store.listFiles(session.collectionId, { actor: actorName(context.currentUser) }) || [];
  const history = buildConversationHistory(session.messages);
  let expandedHits = [];
  let webHits = [];
  let retrievalTrace = { status: "common_knowledge", strategy: "common-knowledge", ...countFileIndexStatus(files) };
  if (shouldRetrieveLocalMaterials({ answerMode, files })) {
    let chunks = await store.listChunks?.({ collectionId: session.collectionId }) || [];
    const vectorMaintenance = await vectorMaintenanceService.ensureChunkEmbeddings(chunks);
    if (vectorMaintenance.updatedFileCount > 0) {
      chunks = await store.listChunks?.({ collectionId: session.collectionId }) || chunks;
    }
    const rewrite = await queryRewriteService.rewrite({ question, files, history, context });
    const retrieval = retrievalService.retrieveHybrid
      ? await retrievalService.retrieveHybrid({
        question: rewrite.query || question,
        originalQuestion: question,
        queries: Array.isArray(rewrite.queries) && rewrite.queries.length
          ? rewrite.queries
          : Array.from(new Set([question, rewrite.query].filter(Boolean))),
        chunks,
        files
      })
      : retrievalService.retrieve({ question: rewrite.query || question, chunks, files });
    expandedHits = expandAdjacentHits({ hits: retrieval.hits, chunks, files, limit: 14, neighborWindow: 1 });
    retrievalTrace = {
      ...retrieval.trace,
      originalHitCount: retrieval.hits.length,
      expandedHitCount: expandedHits.length,
      ...countFileIndexStatus(files),
      vectorMaintenanceStatus: vectorMaintenance.status,
      vectorMaintenanceUpdatedFiles: vectorMaintenance.updatedFileCount,
      vectorMaintenanceUpdatedChunks: vectorMaintenance.updatedChunkCount,
      queryRewriteStatus: rewrite.status,
      queryRewriteEngine: rewrite.engine,
      queryExpansionApplied: Boolean(rewrite.queryExpansionApplied),
      queryPlanFieldCount: countQueryPlanFields(rewrite.queryPlan),
      jurisdictionCounts: rewrite.jurisdictionCounts
    };
    if (answerMode === "web") {
      const webEvidence = await webEvidenceService.collect({ question, hits: expandedHits, files, context });
      webHits = webEvidence.hits || [];
      retrievalTrace = { ...retrievalTrace, ...(webEvidence.trace || {}) };
    }
  }
  const questionMessage = await store.createMessage(session.id, { role: "user", content: question });
  const answer = await answerService.answer({
    answerMode, question, hits: [...expandedHits, ...webHits], files, history, retrievalTrace, context
  });
  const assistantMessage = await store.createMessage(session.id, {
    role: "assistant",
    content: answer.answer,
    answer: answer.answer,
    citations: answer.citations || [],
    retrievalTrace: answer.retrievalTrace
  });
  return { question: questionMessage, message: assistantMessage, answer };
}

function createLegalDocumentService({
  store,
  documentExtractionService = null,
  citationService = createLegalCitationService(),
  now = () => new Date().toISOString(),
  legalModelAnswerer = null,
  embeddingService = null,
  rerankerService = null,
  retrievalService = createLegalRetrievalService({ embeddingService, rerankerService }),
  queryRewriteService = createLegalQueryRewriteService({ legalModelAnswerer, now }),
  answerService = createLegalAnswerService({ citationService, now, legalModelAnswerer }),
  vectorIndexService = createLegalVectorIndexService({ embeddingService }),
  pipelineCheckpointStore = null,
  embeddingModelRevision = "legal-embedding-unconfigured",
  webEvidenceService = createLegalWebEvidenceService({ now }),
  fileIndexingService = null,
  vectorMaintenanceService = null
} = {}) {
  if (!store) throw new Error("legal document store is required");
  const resolvedFileIndexingService = fileIndexingService || createLegalFileIndexingService({
    store,
    documentExtractionService,
    vectorIndexService,
    pipelineCheckpointStore,
    embeddingModelRevision
  });
  const resolvedVectorMaintenanceService = vectorMaintenanceService || createLegalVectorMaintenanceService({
    store,
    vectorIndexService
  });
  const answerSessionDeps = {
    store, queryRewriteService, retrievalService,
    vectorMaintenanceService: resolvedVectorMaintenanceService,
    webEvidenceService, answerService
  };
  const fileReadService = createLegalFileReadService({ store, getManageableCollection });

  async function listCollections(context = {}) {
    const actor = actorName(context.currentUser);
    const collections = await store.listCollections({ actor });
    return Result.ok({ collections: sortLegalCollections(collections.map((collection) => presentCollection(collection, actor))) });
  }

  async function createCollection(input = {}, context = {}) {
    const name = cleanText(input.name);
    if (!name) return Result.fail("资料库名称不能为空");
    const collection = await store.createCollection({
      name,
      description: cleanText(input.description),
      owner: actorName(context.currentUser),
      visibility: "private"
    });
    return Result.ok({ collection: presentCollection(collection, actorName(context.currentUser)) });
  }

  async function getCollection(collectionId, context = {}) {
    const collection = await store.getCollection(cleanText(collectionId), { actor: actorName(context.currentUser) });
    if (!collection) return Result.fail("法律资料库不存在或无权访问", { status: 404 });
    const files = await store.listFiles(collection.id, { actor: actorName(context.currentUser) }) || [];
    return Result.ok({ collection: presentCollection(collection, actorName(context.currentUser)), files });
  }

  async function listSessions(collectionId, context = {}) {
    const collection = await store.getCollection(cleanText(collectionId), { actor: actorName(context.currentUser) });
    if (!collection) return Result.fail("法律资料库不存在或无权访问", { status: 404 });
    const sessions = await store.listSessions?.(collection.id, { actor: actorName(context.currentUser) }) || [];
    return Result.ok({ collection, sessions });
  }

  async function addFile(collectionId, input = {}, context = {}) {
    const collection = await getManageableCollection(collectionId, actorName(context.currentUser));
    if (!collection) return Result.fail("法律资料库不存在或无权管理", { status: 404 });
    const name = cleanText(input.name || input.filename);
    if (!name) return Result.fail("文件名不能为空");
    let file = await store.createFile(collection.id, {
      name,
      filename: cleanText(input.filename) || name,
      contentType: cleanText(input.contentType) || inferContentType(name),
      jurisdiction: normalizeLegalJurisdiction(input.jurisdiction),
      size: Number(input.size || 0),
      indexingStatus: "processing"
    });
    const indexResult = await resolvedFileIndexingService.indexUploadedFile(file, {
      ...input,
      actor: actorName(context.currentUser)
    });
    file = indexResult.file || file;
    return Result.ok({ file, chunks: indexResult.chunks || [], extraction: indexResult.extraction || null, vectorIndex: indexResult.vectorIndex || null });
  }

  async function reindexFile(fileId, context = {}) {
    let file = await store.getFile(cleanText(fileId), { actor: actorName(context.currentUser) });
    if (!file) return Result.fail("法律文件不存在或无权访问", { status: 404 });
    if (!await getManageableCollection(file.collectionId, actorName(context.currentUser))) {
      return Result.fail("法律文件不存在或无权管理", { status: 404 });
    }
    if (!file.originalPath) return Result.fail("原始文件不存在，无法重建索引");
    if (file.indexingStatus === "indexed" && file.indexRevision) {
      return Result.ok({
        file,
        chunks: await store.listChunks?.({ fileId: file.id }) || [],
        extraction: null,
        vectorIndex: null,
        pipeline: { skipped: true, reason: "current index revision already completed" }
      });
    }
    file = await store.updateFile(file.id, {
      status: "uploaded",
      indexingStatus: "processing",
      error: ""
    }) || file;
    const indexResult = await resolvedFileIndexingService.indexUploadedFile(file, {
      stagedPath: file.originalPath,
      manualRetry: true,
      actor: actorName(context.currentUser)
    });
    return Result.ok({
      file: indexResult.file || file,
      chunks: indexResult.chunks || [],
      extraction: indexResult.extraction || null,
      vectorIndex: indexResult.vectorIndex || null
    });
  }

  async function answerQuestion(collectionId, input = {}, context = {}) {
    const collection = await store.getCollection(cleanText(collectionId), { actor: actorName(context.currentUser) });
    if (!collection) return Result.fail("法律资料库不存在或无权访问", { status: 404 });
    const question = cleanText(input.question);
    if (!question) return Result.fail("问题不能为空");
    if (isWebAnswerMode(input.answerMode)) return Result.fail("文件+联网法律问答暂未开放：当前搜索无法稳定提供可校验引用。", { status: 400 });
    const answerMode = normalizeAnswerMode(input.answerMode);
    const session = await store.createSession(collection.id, {
      title: question.slice(0, 40) || "法律问答",
      owner: actorName(context.currentUser)
    });
    const response = await answerInSession(session, question, context, { answerMode });
    return Result.ok({
      session,
      question: response.question,
      message: response.message,
      answer: response.answer.answer,
      answerMode: response.answer.answerMode || answerMode,
      citations: response.answer.citations || [],
      retrievalTrace: response.answer.retrievalTrace,
      engine: response.answer.engine || "legal-local"
    });
  }

  async function addSessionMessage(sessionId, input = {}, context = {}) {
    const session = await store.getSession(cleanText(sessionId), { actor: actorName(context.currentUser) });
    if (!session) return Result.fail("法律问答会话不存在或无权访问", { status: 404 });
    const question = cleanText(input.question || input.content);
    if (!question) return Result.fail("问题不能为空");
    if (isWebAnswerMode(input.answerMode)) return Result.fail("文件+联网法律问答暂未开放：当前搜索无法稳定提供可校验引用。", { status: 400 });
    const answerMode = normalizeAnswerMode(input.answerMode);
    const response = await answerInSession(session, question, context, { answerMode });
    return Result.ok({
      session,
      question: response.question,
      message: response.message,
      answer: response.answer.answer,
      answerMode: response.answer.answerMode || answerMode,
      citations: response.answer.citations || [],
      retrievalTrace: response.answer.retrievalTrace,
      engine: response.answer.engine || "legal-local"
    });
  }

  async function getSession(sessionId, context = {}) {
    return getLegalSession({ store, sessionId: cleanText(sessionId), actor: actorName(context.currentUser) });
  }

  async function clearSessionMessages(sessionId, context = {}) {
    return clearLegalSessionMessages({ store, sessionId: cleanText(sessionId), actor: actorName(context.currentUser) });
  }

  async function getCitationLocator(messageId, citationIndex, context = {}) {
    const message = await store.getMessage?.(cleanText(messageId), { actor: actorName(context.currentUser) });
    if (!message) return Result.fail("引用消息不存在或无权访问", { status: 404 });
    const index = Math.max(0, Number.parseInt(citationIndex, 10) || 0);
    const citation = Array.isArray(message.citations) ? message.citations[index] : null;
    const locator = citationService.buildLocatorFromCitation(citation);
    if (!locator) return Result.fail("引用不存在或定位无效", { status: 404 });
    return Result.ok({ locator, citation });
  }

  const exportMessagePdf = (messageId, context = {}) => exportLegalQaMessagePdf({ store, messageId: cleanText(messageId), actor: actorName(context.currentUser) });

  const answerInSession = (session, question, context, options) =>
    answerLegalSession(answerSessionDeps, session, question, context, options);

  async function getManageableCollection(collectionId, actor) {
    if (typeof store.getManageableCollection === "function") {
      return store.getManageableCollection(cleanText(collectionId), { actor });
    }
    const collection = await store.getCollection(cleanText(collectionId), { actor });
    return collection && canManageLegalCollection(collection, actor) ? collection : null;
  }

  return {
    listCollections, createCollection,
    updateCollectionVisibility: (collectionId, input, context = {}) => updateLegalCollectionVisibility({ store, getManageableCollection, collectionId, input, actor: actorName(context.currentUser) }),
    getCollection, listSessions, addFile, reindexFile,
    listFiles: fileReadService.listFiles,
    getFile: fileReadService.getFile,
    deleteFile: fileReadService.deleteFile,
    getFileContent: fileReadService.getFileContent,
    getFileDisplay: fileReadService.getFileDisplay,
    getOriginalFile: fileReadService.getOriginalFile,
    answerQuestion, addSessionMessage, clearSessionMessages, getCitationLocator,
    exportMessagePdf, getSession
  };
}

function shouldRetrieveLocalMaterials({ answerMode = "file", files = [] } = {}) {
  if (answerMode === "file" || answerMode === "web") return true;
  return files.some((file) => file.indexingStatus === "indexed" || file.status === "indexed");
}

function cleanText(value = "") {
  return String(value || "").trim();
}

function actorName(user = {}) {
  return cleanText(user.username || user.id || "anonymous");
}

function presentCollection(collection = {}, actor = "") {
  return {
    ...collection,
    visibility: normalizeLegalCollectionVisibility(collection.visibility),
    canManage: canManageLegalCollection(collection, actor)
  };
}

async function updateLegalCollectionVisibility({ store, getManageableCollection, collectionId, input = {}, actor = "" }) {
  const collection = await getManageableCollection(collectionId, actor);
  if (!collection) return Result.fail("法律资料库不存在或无权管理", { status: 404 });
  const visibility = normalizeLegalCollectionVisibility(input.visibility);
  const updated = await store.updateCollection(collection.id, { visibility });
  if (!updated) return Result.fail("法律资料库更新失败", { status: 500 });
  return Result.ok({ collection: presentCollection(updated, actor) });
}

function inferContentType(filename = "") {
  const lower = String(filename || "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

function countFileIndexStatus(files = []) {
  const indexedFileCount = files.filter((file) => file.indexingStatus === "indexed" || file.status === "indexed").length;
  const pendingFileCount = files.filter((file) => {
    const status = file.indexingStatus || file.status || "";
    return Boolean(status && status !== "indexed" && status !== "failed");
  }).length;
  const failedFileCount = files.filter((file) => file.indexingStatus === "failed" || file.status === "failed").length;
  return { indexedFileCount, pendingFileCount, failedFileCount };
}

function normalizeAnswerMode(value = "") { return String(value || "").toLowerCase() === "common" ? "common" : "file"; }

function isWebAnswerMode(value = "") { return String(value || "").toLowerCase() === "web"; }

function buildConversationHistory(messages = [], { limit = 8 } = {}) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .slice(-limit)
    .map((message) => ({
      role: message.role,
      content: cleanText(message.content || message.answer || "")
    }))
    .filter((message) => message.content);
}

function countQueryPlanFields(queryPlan = {}) {
  return ["entities", "relations", "jurisdictions", "legalIssues", "documentHints", "ambiguities"]
    .reduce((count, key) => count + (Array.isArray(queryPlan?.[key]) ? queryPlan[key].length : 0), 0);
}

module.exports = {
  createLegalDocumentService,
  buildLegalChunks,
  expandAdjacentHits,
  retrieveChunks,
  normalizeLegalJurisdiction
};
