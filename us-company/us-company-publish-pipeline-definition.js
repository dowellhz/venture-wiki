"use strict";

const {
  definePipelineDefinition
} = require("../workflow-runtime/pipeline-definition.js");

const US_COMPANY_PUBLISH_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "overseas-profile.publish",
  owner: "overseas-profile",
  version: 1,
  designVersion: "us-company-publish-v2",
  inputRevisionVersion: "us-company-candidate-v1",
  budget: { maxAttempts: 2, maxDurationMs: 1800000, maxModelStages: 3 },
  stages: [
    {
      name: "sources",
      externalEffect: true,
      idempotencyKey: "candidate-id:input-revision:sources",
      failurePolicy: "degrade-and-continue",
      artifactKinds: ["research-resource-bundle"]
    },
    { name: "evidence", artifactKinds: ["research-evidence-bundle"] },
    {
      name: "profile",
      externalEffect: true,
      idempotencyKey: "candidate-id:input-revision:profile",
      artifactKinds: ["overseas-company-profile-draft"]
    },
    {
      name: "review",
      externalEffect: true,
      idempotencyKey: "candidate-id:profile-revision:review",
      artifactKinds: ["funding-participant-review"]
    },
    {
      name: "classify",
      externalEffect: true,
      idempotencyKey: "candidate-id:profile-revision:classify",
      artifactKinds: ["directory-classification"]
    },
    {
      name: "publish",
      externalEffect: true,
      idempotencyKey: "company-id:profile-revision:publish",
      artifactKinds: ["overseas-company-version"]
    },
    {
      name: "identity",
      externalEffect: true,
      idempotencyKey: "company-id:profile-revision:identity",
      artifactKinds: ["entity-identity-projection"]
    }
  ],
  terminalStage: "identity"
});

module.exports = { US_COMPANY_PUBLISH_PIPELINE_DEFINITION };
