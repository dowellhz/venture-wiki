"use strict";

const {
  definePipelineDefinition
} = require("../workflow-runtime/pipeline-definition.js");

const PUBLIC_ENRICHMENT_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "company.public-enrichment",
  owner: "content-generation",
  version: 1,
  designVersion: "public-enrichment-v3",
  inputRevisionVersion: "company-material-v1",
  budget: { maxSearchRounds: 3, maxResearchCalls: 1 },
  stages: [
    {
      name: "profile-first",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:profile-first",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    {
      name: "fallback-public-info",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:fallback-public-info",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    { name: "identity-review", artifactKinds: ["entity-relevance-decision"] },
    {
      name: "ai-research",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:ai-research",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-report"]
    },
    {
      name: "financing-supplement",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:financing-supplement",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    { name: "evidence-normalized", artifactKinds: ["research-evidence-bundle"] }
  ],
  terminalStage: "evidence-normalized"
});

module.exports = { PUBLIC_ENRICHMENT_PIPELINE_DEFINITION };
