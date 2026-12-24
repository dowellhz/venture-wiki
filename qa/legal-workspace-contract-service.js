"use strict";

const { Result } = require("../shared/result.js");

const LEGAL_WORKSPACE_CONTRACTS = Object.freeze([
  query("retrieval.legal.collections"),
  command("retrieval.legal.collection.create"),
  query("retrieval.legal.collection.read"),
  command("retrieval.legal.collection.visibility"),
  query("retrieval.legal.collection.files"),
  command("retrieval.legal.collection.add-file"),
  command("retrieval.legal.collection.answer"),
  query("retrieval.legal.collection.sessions"),
  query("retrieval.legal.file.read"),
  command("retrieval.legal.file.delete"),
  command("retrieval.legal.file.reindex"),
  query("retrieval.legal.file.content"),
  query("retrieval.legal.file.display"),
  query("retrieval.legal.file.original"),
  query("retrieval.legal.session.read"),
  command("retrieval.legal.session.add-message"),
  command("retrieval.legal.session.clear"),
  query("retrieval.legal.citation.locator"),
  query("retrieval.legal.message.export-pdf")
]);

function createLegalWorkspaceContractRuntime({ port } = {}) {
  const service = Object.freeze({
    listCollections: (_message, context) => invoke(port, "listCollections", [context]),
    createCollection: (message = {}, context) => invoke(port, "createCollection", [message.input, context]),
    getCollection: (message = {}, context) => invoke(port, "getCollection", [message.collectionId, context]),
    updateCollectionVisibility: (message = {}, context) => invoke(
      port, "updateCollectionVisibility", [message.collectionId, message.input, context]
    ),
    listFiles: (message = {}, context) => invoke(port, "listFiles", [message.collectionId, context]),
    addFile: (message = {}, context) => invoke(
      port, "addFile", [message.collectionId, message.input, context]
    ),
    answerQuestion: (message = {}, context) => invoke(
      port, "answerQuestion", [message.collectionId, message.input, context]
    ),
    listSessions: (message = {}, context) => invoke(port, "listSessions", [message.collectionId, context]),
    getFile: (message = {}, context) => invoke(port, "getFile", [message.fileId, context]),
    deleteFile: (message = {}, context) => invoke(port, "deleteFile", [message.fileId, context]),
    reindexFile: (message = {}, context) => invoke(port, "reindexFile", [message.fileId, context]),
    getFileContent: (message = {}, context) => invoke(port, "getFileContent", [message.fileId, context]),
    getFileDisplay: (message = {}, context) => invoke(port, "getFileDisplay", [message.fileId, context]),
    getOriginalFile: (message = {}, context) => invoke(port, "getOriginalFile", [message.fileId, context]),
    getSession: (message = {}, context) => invoke(port, "getSession", [message.sessionId, context]),
    addSessionMessage: (message = {}, context) => invoke(
      port, "addSessionMessage", [message.sessionId, message.input, context]
    ),
    clearSessionMessages: (message = {}, context) => invoke(
      port, "clearSessionMessages", [message.sessionId, context]
    ),
    getCitationLocator: (message = {}, context) => invoke(
      port, "getCitationLocator", [message.fileId, message.pageNumber, context]
    ),
    exportMessagePdf: (message = {}, context) => invoke(
      port, "exportMessagePdf", [message.messageId, context]
    )
  });
  return {
    service,
    contractHandlers: LEGAL_WORKSPACE_CONTRACTS.map((contract) => ({
      kind: contract.kind,
      name: contract.name,
      version: contract.version,
      handler: LEGAL_HANDLER_BY_NAME[contract.name](service)
    }))
  };
}

const LEGAL_HANDLER_BY_NAME = Object.freeze({
  "retrieval.legal.collections": (service) => service.listCollections,
  "retrieval.legal.collection.create": (service) => service.createCollection,
  "retrieval.legal.collection.read": (service) => service.getCollection,
  "retrieval.legal.collection.visibility": (service) => service.updateCollectionVisibility,
  "retrieval.legal.collection.files": (service) => service.listFiles,
  "retrieval.legal.collection.add-file": (service) => service.addFile,
  "retrieval.legal.collection.answer": (service) => service.answerQuestion,
  "retrieval.legal.collection.sessions": (service) => service.listSessions,
  "retrieval.legal.file.read": (service) => service.getFile,
  "retrieval.legal.file.delete": (service) => service.deleteFile,
  "retrieval.legal.file.reindex": (service) => service.reindexFile,
  "retrieval.legal.file.content": (service) => service.getFileContent,
  "retrieval.legal.file.display": (service) => service.getFileDisplay,
  "retrieval.legal.file.original": (service) => service.getOriginalFile,
  "retrieval.legal.session.read": (service) => service.getSession,
  "retrieval.legal.session.add-message": (service) => service.addSessionMessage,
  "retrieval.legal.session.clear": (service) => service.clearSessionMessages,
  "retrieval.legal.citation.locator": (service) => service.getCitationLocator,
  "retrieval.legal.message.export-pdf": (service) => service.exportMessagePdf
});

function invoke(port, method, args = []) {
  return typeof port?.[method] === "function"
    ? port[method](...args)
    : Result.fail(`Legal workspace capability unavailable: ${method}`, { unavailable: true });
}

function query(name) {
  return Object.freeze({ kind: "query", name, version: 1, role: "handles" });
}

function command(name) {
  return Object.freeze({ kind: "command", name, version: 1, role: "handles" });
}

module.exports = { LEGAL_WORKSPACE_CONTRACTS, createLegalWorkspaceContractRuntime };
