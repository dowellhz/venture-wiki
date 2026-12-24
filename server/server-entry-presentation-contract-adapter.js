"use strict";

function createEntryPresentationContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Entry presentation application module catalog is required");
  }
  const execute = (kind, name, message) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message
  });
  return Object.freeze({
    ensurePresentation: (entryId, options) => execute(
      "command", "content-generation.entry-presentation.ensure", { entryId, options }
    ),
    invalidateEntry: (entryId, reason) => execute(
      "command", "content-generation.entry-presentation.invalidate", { entryId, reason }
    ),
    readPresentationStatus: (entryId) => execute(
      "query", "content-generation.entry-presentation.status", { entryId }
    ),
    readPresentationDownload: (entryId) => execute(
      "query", "content-generation.entry-presentation.download", { entryId }
    )
  });
}

module.exports = { createEntryPresentationContractAdapter };
