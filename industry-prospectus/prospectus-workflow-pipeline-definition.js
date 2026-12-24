"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "industry-prospectus.analysis-workflow",
  owner: "industry-automation",
  version: 1,
  designVersion: "prospectus-analysis-workflow-v1",
  inputRevisionVersion: "prospectus-request-v1",
  budget: {
    maxAttempts: 3,
    maxDurationMs: 90 * 60 * 1000,
    maxRetentionMs: 30 * 24 * 60 * 60 * 1000,
    maxQualityRepairAttempts: 2,
    maxResearchQueries: 14
  },
  stages: [
    {
      name: "prospectus-submit",
      externalEffect: true,
      idempotencyKey: "prospectus-id:submit",
      artifactKinds: ["prospectus-task"]
    },
    {
      name: "prospectus-fetch",
      externalEffect: true,
      idempotencyKey: "prospectus-id:filing-identity:pdf",
      failurePolicy: "retry-stage",
      artifactKinds: ["prospectus-pdf-reference"]
    },
    {
      name: "prospectus-parse",
      externalEffect: true,
      idempotencyKey: "pdf-content-hash:ocr-design-version",
      failurePolicy: "retry-stage",
      artifactKinds: ["prospectus-parsed-artifact"]
    },
    {
      name: "prospectus-analysis",
      externalEffect: true,
      idempotencyKey: "prospectus-id:evidence-revision:analysis-design-version",
      failurePolicy: "retry-stage",
      artifactKinds: ["prospectus-research-dossier", "prospectus-analysis-report"]
    },
    {
      name: "prospectus-quality",
      artifactKinds: ["prospectus-quality-decision"]
    },
    {
      name: "prospectus-persist",
      externalEffect: true,
      idempotencyKey: "prospectus-id:analysis-revision:draft",
      artifactKinds: ["entry-draft-reference"]
    },
    {
      name: "prospectus-publish",
      externalEffect: true,
      idempotencyKey: "draft-id:draft-revision:publish",
      artifactKinds: ["entry-publication-result"]
    }
  ],
  terminalStage: "prospectus-publish"
});

module.exports = { PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION };
