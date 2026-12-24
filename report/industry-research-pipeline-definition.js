"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const INDUSTRY_RESEARCH_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "industry-report.research",
  owner: "content-generation",
  version: 1,
  designVersion: "industry-research-pipeline-v2",
  inputRevisionVersion: "industry-research-input-v1",
  budget: { maxResearchCalls: 1, maxTransportAttempts: 2 },
  stages: [
    {
      name: "plan",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:plan",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-plan"]
    },
    {
      name: "seed-source",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:seed-source",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    {
      name: "generate",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:generate",
      artifactKinds: ["industry-research-report"]
    },
    {
      name: "source-audit",
      externalEffect: true,
      idempotencyKey: "task-id:report-revision:source-audit",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-source-audit"]
    },
    { name: "evidence-normalized", artifactKinds: ["research-evidence-bundle"] }
  ],
  terminalStage: "evidence-normalized"
});

module.exports = { INDUSTRY_RESEARCH_PIPELINE_DEFINITION };
