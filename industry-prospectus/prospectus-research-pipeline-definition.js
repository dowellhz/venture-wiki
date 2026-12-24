"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const PROSPECTUS_RESEARCH_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "industry-prospectus.research-evidence",
  owner: "industry-automation",
  version: 1,
  designVersion: "prospectus-research-evidence-v1",
  inputRevisionVersion: "prospectus-filing-identity-v1",
  budget: { maxResearchQueries: 14, maxExternalSources: 20 },
  stages: [{
    name: "evidence_ready",
    externalEffect: true,
    idempotencyKey: "prospectus-id:filing-identity:evidence",
    artifactKinds: ["prospectus-research-dossier", "research-evidence-bundle"]
  }],
  terminalStage: "evidence_ready"
});

module.exports = { PROSPECTUS_RESEARCH_PIPELINE_DEFINITION };
