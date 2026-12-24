"use strict";

function createMeetingPrepContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Meeting prep application module catalog is required");
  }
  const execute = (kind, name, message, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message,
    ...(context === undefined ? {} : { context })
  });
  return Object.freeze({
    parse: (text, context) => execute(
      "command", "content-generation.meeting-prep.parse-request", { text }, context
    ),
    generate: (request, context) => execute(
      "command", "content-generation.meeting-prep.generate", { request }, context
    ),
    getLatest: (briefId) => execute(
      "query", "content-generation.meeting-prep.read", { briefId }
    ),
    listByCompany: (companyId, options) => execute(
      "query", "content-generation.meeting-prep.list-by-company", { companyId, options }
    ),
    renderBriefPdf: (brief) => execute(
      "query", "content-generation.meeting-prep.render-pdf", { brief }
    )
  });
}

module.exports = { createMeetingPrepContractAdapter };
