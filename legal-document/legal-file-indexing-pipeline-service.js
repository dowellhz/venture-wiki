"use strict";

const { createDurablePipelineService } = require("../shared/durable-pipeline-service.js");
const { assertPipelineImplementation } = require("../workflow-runtime/pipeline-definition.js");
const {
  LEGAL_FILE_INDEXING_PIPELINE_DEFINITION
} = require("./legal-file-indexing-pipeline-definition.js");

function createLegalFileIndexingPipelineService({
  checkpointStore,
  fileId,
  inputRevision,
  modelRevision = "legal-embedding-unconfigured",
  retainOriginal,
  extractContent,
  persistIndex,
  completeIndex,
  now
} = {}) {
  for (const [name, value] of Object.entries({ retainOriginal, extractContent, persistIndex, completeIndex })) {
    if (typeof value !== "function") throw new TypeError(`${name} is required`);
  }
  const definition = LEGAL_FILE_INDEXING_PIPELINE_DEFINITION;
  const operations = {
    "original-retained": retainOriginal,
    "content-extracted": extractContent,
    "index-persisted": persistIndex,
    completed: completeIndex
  };
  assertPipelineImplementation(definition, { stages: Object.keys(operations) });
  const steps = definition.stages.map((stage) => ({
    name: stage.name,
    version: "1",
    usesModel: stage.name === "index-persisted",
    run: operations[stage.name]
  }));
  return createDurablePipelineService({
    store: checkpointStore,
    namespace: definition.name,
    ownerId: String(fileId || "").trim(),
    inputRevision,
    modelRevision,
    steps,
    maxAttempts: definition.budget.maxAttempts,
    maxDurationMs: definition.budget.maxDurationMs,
    retentionMs: definition.budget.maxRetentionMs,
    designVersion: definition.designVersion,
    promptVersion: "legal-file-indexing-stage-v1",
    ...(now ? { now } : {})
  });
}

module.exports = { createLegalFileIndexingPipelineService };
