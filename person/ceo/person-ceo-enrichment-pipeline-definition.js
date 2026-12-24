"use strict";

const {
  definePipelineDefinition
} = require("../../workflow-runtime/pipeline-definition.js");

const PERSON_CEO_ENRICHMENT_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "person.ceo-enrichment",
  owner: "person-domain",
  version: 1,
  designVersion: "person-ceo-enrichment-v3",
  inputRevisionVersion: "person-company-signature-v1",
  budget: {
    maxSearchRounds: 2,
    maxQueries: 18,
    maxStoredPages: 24,
    maxStoredPageChars: 8000
  },
  stages: [
    { name: "planned", artifactKinds: ["person-research-plan"] },
    {
      name: "sources_collected",
      externalEffect: true,
      idempotencyKey: "person-id:input-revision:sources",
      artifactKinds: ["research-resource-bundle"]
    },
    { name: "evidence_normalized", artifactKinds: ["research-evidence-bundle"] },
    {
      name: "facts_extracted",
      externalEffect: true,
      idempotencyKey: "person-id:input-revision:facts",
      artifactKinds: ["person-fact-candidates"]
    },
    {
      name: "facts_cleaned",
      externalEffect: true,
      idempotencyKey: "person-id:input-revision:cleaned-facts",
      artifactKinds: ["person-profile-draft"]
    },
    {
      name: "completed",
      externalEffect: true,
      idempotencyKey: "person-id:input-revision:completed",
      artifactKinds: ["person-entry-version"]
    }
  ],
  terminalStage: "completed"
});

module.exports = { PERSON_CEO_ENRICHMENT_PIPELINE_DEFINITION };
