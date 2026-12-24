"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const LEGAL_FILE_INDEXING_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "legal-document.file-indexing",
  owner: "legal-knowledge",
  version: 1,
  designVersion: "legal-file-indexing-v1",
  inputRevisionVersion: "legal-file-content-v1",
  budget: {
    maxAttempts: 2,
    maxDurationMs: 30 * 60 * 1000,
    maxRetentionMs: 30 * 24 * 60 * 60 * 1000
  },
  stages: [
    {
      name: "original-retained",
      externalEffect: true,
      idempotencyKey: "legal-file-id:input-revision:original",
      artifactKinds: ["legal-original-reference"]
    },
    {
      name: "content-extracted",
      externalEffect: true,
      idempotencyKey: "legal-file-id:input-revision:extracted",
      artifactKinds: ["legal-extracted-reference"]
    },
    {
      name: "index-persisted",
      externalEffect: true,
      idempotencyKey: "legal-file-id:input-revision:index",
      artifactKinds: ["legal-index-reference"]
    },
    {
      name: "completed",
      externalEffect: true,
      idempotencyKey: "legal-file-id:input-revision:completed",
      artifactKinds: ["legal-file-status"]
    }
  ],
  terminalStage: "completed"
});

module.exports = { LEGAL_FILE_INDEXING_PIPELINE_DEFINITION };
