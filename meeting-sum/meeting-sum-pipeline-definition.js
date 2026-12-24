"use strict";

const {
  definePipelineDefinition
} = require("../workflow-runtime/pipeline-definition.js");

const MEETING_SUM_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "meeting-sum.generate",
  owner: "content-generation",
  version: 1,
  designVersion: "meeting-sum-pipeline-v2",
  inputRevisionVersion: "meeting-sum-input-v1",
  budget: { maxQualityRepairAttempts: 2, maxResearchQueries: 12 },
  stages: [
    { name: "document-extracted", artifactKinds: ["meeting-source-document"] },
    { name: "document-analyzed", artifactKinds: ["meeting-analysis"] },
    { name: "research-plan-built", artifactKinds: ["research-plan"] },
    {
      name: "research-completed",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:research-completed",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    {
      name: "agentic-research-completed",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:agentic-research-completed",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-report"]
    },
    { name: "research-analyzed", artifactKinds: ["meeting-research-analysis"] },
    { name: "evidence-normalized", artifactKinds: ["research-evidence-bundle"] },
    { name: "data-verified", artifactKinds: ["meeting-data-verification"] },
    {
      name: "report-synthesized",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:report-synthesized",
      artifactKinds: ["meeting-report-draft"]
    },
    {
      name: "best-draft-persisted",
      externalEffect: true,
      idempotencyKey: "report-id:content-revision",
      artifactKinds: ["meeting-report-version"]
    },
    { name: "quality-completed", artifactKinds: ["quality-decision"] },
    {
      name: "completed",
      externalEffect: true,
      idempotencyKey: "report-id:content-revision:completed",
      artifactKinds: ["meeting-report-version"]
    }
  ],
  terminalStage: "completed"
});

module.exports = { MEETING_SUM_PIPELINE_DEFINITION };
