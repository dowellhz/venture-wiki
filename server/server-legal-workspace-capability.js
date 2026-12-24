"use strict";

const LEGAL_WORKSPACE_METHODS = Object.freeze([
  "listCollections",
  "createCollection",
  "getCollection",
  "updateCollectionVisibility",
  "listFiles",
  "addFile",
  "answerQuestion",
  "listSessions",
  "getFile",
  "deleteFile",
  "reindexFile",
  "getFileContent",
  "getFileDisplay",
  "getOriginalFile",
  "getSession",
  "addSessionMessage",
  "clearSessionMessages",
  "getCitationLocator",
  "exportMessagePdf"
]);

function createDeferredLegalWorkspacePort(container) {
  return Object.freeze(Object.fromEntries(LEGAL_WORKSPACE_METHODS.map((method) => [
    method,
    (...args) => container.get("legalDocumentService")[method](...args)
  ])));
}

module.exports = { createDeferredLegalWorkspacePort };
