"use strict";

const {
  definePipelineDefinition
} = require("../workflow-runtime/pipeline-definition.js");

const MEETING_PREP_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "meeting-prep.generate",
  owner: "content-generation",
  version: 1,
  designVersion: "meeting-prep-pipeline-v2",
  inputRevisionVersion: "meeting-prep-input-v1",
  budget: {
    maxQualityRepairAttempts: 2,
    maxResearchRounds: 3
  },
  stages: [
    { name: "internal-knowledge-loaded", artifactKinds: ["internal-knowledge"] },
    { name: "prior-research-loaded", artifactKinds: ["prior-research"] },
    { name: "research-plan-built", artifactKinds: ["research-plan"] },
    {
      name: "resources-collected",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:resources-collected",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    {
      name: "research-completed",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:research-completed",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-report"]
    },
    { name: "evidence-normalized", artifactKinds: ["research-evidence-bundle"] },
    { name: "brief-built", artifactKinds: ["meeting-brief-draft"] },
    {
      name: "person-claims-audited",
      externalEffect: true,
      idempotencyKey: "task-id:input-revision:person-claims-audited",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["person-claim-audit"]
    },
    {
      name: "best-draft-persisted",
      externalEffect: true,
      idempotencyKey: "brief-id:content-revision",
      artifactKinds: ["meeting-brief-version"]
    },
    { name: "quality-completed", artifactKinds: ["quality-decision"] },
    {
      name: "completed",
      externalEffect: true,
      idempotencyKey: "brief-id:content-revision:completed",
      artifactKinds: ["meeting-brief-version"]
    }
  ],
  terminalStage: "completed"
});

module.exports = { MEETING_PREP_PIPELINE_DEFINITION };
