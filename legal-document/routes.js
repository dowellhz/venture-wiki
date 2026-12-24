"use strict";

const { createLegalDocumentService } = require("./legal-document-service.js");
const { createInMemoryLegalDocumentStore } = require("./legal-document-store.js");
const { createFileLegalDocumentStore } = require("./legal-document-file-store.js");
const { createLegalWebEvidenceService } = require("./legal-web-evidence-service.js");

function createLegalDocumentRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  legalDocumentService = null,
  legalDocumentStore = null,
  pipelineCheckpointStore = null,
  documentExtractionService = null,
  legalModelAnswerer = null,
  embeddingService = null,
  rerankerService = null,
  queryRewriteService = null,
  retrievalService = null,
  answerService = null,
  webEvidenceService = null,
  crawlerService = null,
  rootDir = ""
} = {}) {
  const service = legalDocumentService || createDefaultLegalDocumentService({
    legalDocumentStore,
    rootDir,
    pipelineCheckpointStore,
    documentExtractionService,
    legalModelAnswerer,
    embeddingService,
    rerankerService,
    queryRewriteService,
    retrievalService,
    answerService,
    webEvidenceService,
    crawlerService
  });

  async function handle(req, res, url, context = {}) {
    if (!url.pathname.startsWith("/api/legal")) return false;

    if (req.method === "GET" && url.pathname === "/api/legal/collections") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.listCollections(context));
    }
    if (req.method === "POST" && url.pathname === "/api/legal/collections") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.createCollection(await readBodyJson(req), context));
    }

    const collectionFileMatch = url.pathname.match(/^\/api\/legal\/collections\/([^/]+)\/files$/);
    if (collectionFileMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.listFiles(decodeURIComponent(collectionFileMatch[1]), context));
    }
    if (collectionFileMatch && req.method === "POST") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.addFile(decodeURIComponent(collectionFileMatch[1]), await readBodyJson(req), context));
    }

    const collectionQaMatch = url.pathname.match(/^\/api\/legal\/collections\/([^/]+)\/qa$/);
    if (collectionQaMatch && req.method === "POST") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.answerQuestion(decodeURIComponent(collectionQaMatch[1]), await readBodyJson(req), context));
    }

    const collectionSessionsMatch = url.pathname.match(/^\/api\/legal\/collections\/([^/]+)\/sessions$/);
    if (collectionSessionsMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.listSessions(decodeURIComponent(collectionSessionsMatch[1]), context));
    }

    const collectionMatch = url.pathname.match(/^\/api\/legal\/collections\/([^/]+)$/);
    if (collectionMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getCollection(decodeURIComponent(collectionMatch[1]), context));
    }
    if (collectionMatch && req.method === "PATCH") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.updateCollectionVisibility(
        decodeURIComponent(collectionMatch[1]),
        await readBodyJson(req),
        context
      ));
    }

    const fileMatch = url.pathname.match(/^\/api\/legal\/files\/([^/]+)$/);
    if (fileMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getFile(decodeURIComponent(fileMatch[1]), context));
    }
    if (fileMatch && req.method === "DELETE") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.deleteFile(decodeURIComponent(fileMatch[1]), context));
    }
    const fileReindexMatch = url.pathname.match(/^\/api\/legal\/files\/([^/]+)\/reindex$/);
    if (fileReindexMatch && req.method === "POST") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.reindexFile(decodeURIComponent(fileReindexMatch[1]), context));
    }

    const fileContentMatch = url.pathname.match(/^\/api\/legal\/files\/([^/]+)\/content$/);
    if (fileContentMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getFileContent(decodeURIComponent(fileContentMatch[1]), context));
    }

    const fileDisplayMatch = url.pathname.match(/^\/api\/legal\/files\/([^/]+)\/display$/);
    if (fileDisplayMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getFileDisplay(decodeURIComponent(fileDisplayMatch[1]), context));
    }

    const fileOriginalMatch = url.pathname.match(/^\/api\/legal\/files\/([^/]+)\/original$/);
    if (fileOriginalMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendOriginalFile(res, await service.getOriginalFile(decodeURIComponent(fileOriginalMatch[1]), context));
    }

    const sessionMatch = url.pathname.match(/^\/api\/legal\/qa\/sessions\/([^/]+)$/);
    if (sessionMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getSession(decodeURIComponent(sessionMatch[1]), context));
    }
    const messagePdfMatch = url.pathname.match(/^\/api\/legal\/qa\/messages\/([^/]+)\/pdf$/);
    if (messagePdfMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendPdf(res, await service.exportMessagePdf(decodeURIComponent(messagePdfMatch[1]), context));
    }
    const sessionMessagesMatch = url.pathname.match(/^\/api\/legal\/qa\/sessions\/([^/]+)\/messages$/);
    if (sessionMessagesMatch && req.method === "POST") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.addSessionMessage(decodeURIComponent(sessionMessagesMatch[1]), await readBodyJson(req), context));
    }
    if (sessionMessagesMatch && req.method === "DELETE") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.clearSessionMessages(decodeURIComponent(sessionMessagesMatch[1]), context));
    }

    const citationLocatorMatch = url.pathname.match(/^\/api\/legal\/citations\/([^/]+)\/(\d+)\/locator$/);
    if (citationLocatorMatch && req.method === "GET") {
      logApi(req.method, url.pathname);
      return sendResult(res, await service.getCitationLocator(decodeURIComponent(citationLocatorMatch[1]), citationLocatorMatch[2], context));
    }

    return false;
  }

  async function sendResult(res, result) {
    await json(res, result, result?.ok === false ? (result.status || 400) : 200);
    return true;
  }

  async function sendOriginalFile(res, result) {
    if (!result?.ok) {
      await json(res, result, result?.status || 400);
      return true;
    }
    res.writeHead(200, {
      "content-type": result.contentType || "application/octet-stream",
      "content-disposition": `inline; filename="${safeHeaderFilename(result.filename || "legal-document")}"`,
      "cache-control": "no-store"
    });
    res.end(result.buffer);
    return true;
  }

  async function sendPdf(res, result) {
    if (!result?.ok) {
      await json(res, result, result?.status || 400);
      return true;
    }
    res.writeHead(200, {
      "content-type": result.contentType || "application/pdf",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename || "legal-qa.pdf")}`,
      "cache-control": "no-store"
    });
    res.end(result.buffer);
    return true;
  }

  return { handle, legalDocumentService: service };
}

function createDefaultLegalDocumentService(options = {}) {
  const store = options.legalDocumentStore || (options.rootDir
    ? createFileLegalDocumentStore({ rootDir: options.rootDir })
    : createInMemoryLegalDocumentStore());
  const webEvidenceService = options.webEvidenceService || (options.crawlerService
    ? createLegalWebEvidenceService({ crawlerService: options.crawlerService })
    : null);
  return createLegalDocumentService({
    store,
    pipelineCheckpointStore: options.pipelineCheckpointStore,
    documentExtractionService: options.documentExtractionService,
    legalModelAnswerer: options.legalModelAnswerer || undefined,
    embeddingService: options.embeddingService || undefined,
    rerankerService: options.rerankerService || undefined,
    queryRewriteService: options.queryRewriteService || undefined,
    retrievalService: options.retrievalService || undefined,
    answerService: options.answerService || undefined,
    webEvidenceService: webEvidenceService || undefined
  });
}

function safeHeaderFilename(value = "") {
  return String(value || "legal-document").replace(/["\r\n]/g, "_");
}

module.exports = {
  createLegalDocumentRoutes
};
