"use strict";

function createContentGenerationContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Content Generation application module catalog is required");
  }
  const executeCommand = (name, message, context) => applicationModuleCatalog.executeContract({
    kind: "command",
    name,
    version: 1,
    message,
    context
  });
  const executeQuery = (name, message) => applicationModuleCatalog.executeContract({
    kind: "query",
    name,
    version: 1,
    message
  });
  return Object.freeze({
    submitBatch: (message) => executeCommand("content-generation.batch.submit", message),
    getBatchStatus: (batchId) => executeQuery("content-generation.batch.status", { batchId }),
    listRecentBatches: (limit) => executeQuery("content-generation.batch.recent", { limit }),
    ingestMaterials: (message, context) => executeCommand(
      "content-generation.ingest-materials",
      message,
      context
    ),
    researchCompany: (message) => executeCommand("content-generation.company-research", message)
  });
}

module.exports = { createContentGenerationContractAdapter };
