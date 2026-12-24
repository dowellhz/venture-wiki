"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const PAPER_RESEARCH_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "industry-paper.research",
  owner: "industry-automation",
  version: 1,
  designVersion: "paper_research_v1",
  inputRevisionVersion: "paper-analysis-input-v1",
  budget: { maxResearchCalls: 1 },
  stages: [{
    name: "researched",
    externalEffect: true,
    idempotencyKey: "paper-id:input-revision:research",
    artifactKinds: ["research-report", "research-evidence-bundle"]
  }],
  terminalStage: "researched"
});

const PAPER_FINALIZATION_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "industry-paper.finalization",
  owner: "industry-automation",
  version: 1,
  designVersion: "paper_finalization_v1",
  inputRevisionVersion: "paper-finalization-input-v1",
  budget: { maxModelCalls: 1, maxAttemptsPerCall: 2 },
  stages: [{
    name: "finalized",
    externalEffect: true,
    idempotencyKey: "paper-id:draft-revision:finalize",
    artifactKinds: ["industry-paper-report"]
  }],
  terminalStage: "finalized"
});

module.exports = {
  PAPER_FINALIZATION_PIPELINE_DEFINITION,
  PAPER_RESEARCH_PIPELINE_DEFINITION
};
