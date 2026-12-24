"use strict";

function createLegalWorkspaceContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Legal workspace application module catalog is required");
  }
  const execute = (kind, name, message = {}, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message,
    context
  });
  return Object.freeze({
    listCollections: (context) => execute("query", "retrieval.legal.collections", {}, context),
    createCollection: (input, context) => execute(
      "command", "retrieval.legal.collection.create", { input }, context
    ),
    getCollection: (collectionId, context) => execute(
      "query", "retrieval.legal.collection.read", { collectionId }, context
    ),
    updateCollectionVisibility: (collectionId, input, context) => execute(
      "command", "retrieval.legal.collection.visibility", { collectionId, input }, context
    ),
    listFiles: (collectionId, context) => execute(
      "query", "retrieval.legal.collection.files", { collectionId }, context
    ),
    addFile: (collectionId, input, context) => execute(
      "command", "retrieval.legal.collection.add-file", { collectionId, input }, context
    ),
    answerQuestion: (collectionId, input, context) => execute(
      "command", "retrieval.legal.collection.answer", { collectionId, input }, context
    ),
    listSessions: (collectionId, context) => execute(
      "query", "retrieval.legal.collection.sessions", { collectionId }, context
    ),
    getFile: (fileId, context) => execute("query", "retrieval.legal.file.read", { fileId }, context),
    deleteFile: (fileId, context) => execute(
      "command", "retrieval.legal.file.delete", { fileId }, context
    ),
    reindexFile: (fileId, context) => execute(
      "command", "retrieval.legal.file.reindex", { fileId }, context
    ),
    getFileContent: (fileId, context) => execute(
      "query", "retrieval.legal.file.content", { fileId }, context
    ),
    getFileDisplay: (fileId, context) => execute(
      "query", "retrieval.legal.file.display", { fileId }, context
    ),
    getOriginalFile: (fileId, context) => execute(
      "query", "retrieval.legal.file.original", { fileId }, context
    ),
    getSession: (sessionId, context) => execute(
      "query", "retrieval.legal.session.read", { sessionId }, context
    ),
    addSessionMessage: (sessionId, input, context) => execute(
      "command", "retrieval.legal.session.add-message", { sessionId, input }, context
    ),
    clearSessionMessages: (sessionId, context) => execute(
      "command", "retrieval.legal.session.clear", { sessionId }, context
    ),
    getCitationLocator: (fileId, pageNumber, context) => execute(
      "query", "retrieval.legal.citation.locator", { fileId, pageNumber }, context
    ),
    exportMessagePdf: (messageId, context) => execute(
      "query", "retrieval.legal.message.export-pdf", { messageId }, context
    )
  });
}

module.exports = { createLegalWorkspaceContractAdapter };
