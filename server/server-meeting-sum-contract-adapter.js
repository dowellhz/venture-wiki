"use strict";

function createMeetingSumContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Meeting sum application module catalog is required");
  }
  const execute = (kind, name, message, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message,
    context
  });
  return Object.freeze({
    generate: (message, context) => execute(
      "command", "content-generation.meeting-sum.generate", message, context
    ),
    read: (requestId) => execute(
      "query", "content-generation.meeting-sum.read", { requestId }
    ),
    readByRequestId: (requestId) => execute(
      "query", "content-generation.meeting-sum.read-by-request-id", { requestId }
    ),
    listVersions: (requestId, options) => execute(
      "query", "content-generation.meeting-sum.versions", { requestId, options }
    ),
    renderPdf: (requestId) => execute(
      "query", "content-generation.meeting-sum.render-pdf", { requestId }
    )
  });
}

module.exports = { createMeetingSumContractAdapter };
