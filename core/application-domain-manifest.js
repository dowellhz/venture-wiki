"use strict";

const APPLICATION_DOMAIN_MANIFEST = Object.freeze([
  domain("Control Plane", "control-plane", "../control-plane/module.js", "createControlPlaneModule"),
  domain("Entity Identity", "entity-identity", "../identity/module.js", "createEntityIdentityModule"),
  domain("Knowledge Entry", "entry", "../entry/module.js", "createEntryModule"),
  domain("Research and Evidence", "research", "../research/module.js", "createResearchModule"),
  domain("Content Generation", "content-generation", "../ingest/module.js", "createContentGenerationModule"),
  domain("Quality Decision", "quality-decision", "../quality/module.js", "createQualityDecisionModule"),
  domain("Workflow Runtime", "workflow-runtime", "../workflow-runtime/module.js", "createWorkflowRuntimeModule"),
  domain("Automation Family", "automation", "../automation/module.js", "createAutomationModule"),
  domain("Retrieval and QA", "retrieval-qa", "../qa/module.js", "createRetrievalQaModule"),
  domain("Reporting and Delivery", "reporting", "../report/module.js", "createReportingModule")
]);

function domain(logicalDomain, moduleName, entrypoint, factory) {
  return Object.freeze({ logicalDomain, moduleName, entrypoint, factory });
}

module.exports = { APPLICATION_DOMAIN_MANIFEST };
