"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..");

test("governance HTTP adapters depend only on versioned service boundaries", () => {
  const financing = read("routes/financing-radar-routes.js");
  const runtimeConfig = read("routes/runtime-config-routes.js");
  const tokenUsage = read("routes/token-usage-routes.js");
  const wikiLint = read("routes/wiki-lint-routes.js");
  const group = read("routes/api-governance-route-group.js");

  assert.doesNotMatch(financing, /radar-company|state-update-service|postgresWikiStore|readState|writeState/);
  assert.doesNotMatch(runtimeConfig, /operations\/runtime-config|updateRuntimeEnvConfig|modelConnectionService|chromiumSearchAdminClient|openDeepResearchClient/);
  assert.doesNotMatch(tokenUsage, /token-usage-projection-service|postgresWikiStore|readAuditEvents/);
  assert.doesNotMatch(wikiLint, /postgresWikiStore|readFullStateFallback|researchWikiLintFinding|startBackgroundJob|runCancelableJob/);
  assert.doesNotMatch(group, /applicationModuleCatalog|postgresWikiStore|getModelConfig|getEditableRuntimeConfig|updateRuntimeEnvConfig|modelConnectionService|chromiumSearchAdminClient/);
});

test("Wiki Lint research enters the durable Workflow Runtime queue", () => {
  const route = read("routes/wiki-lint-routes.js");
  const registry = read("routes/api-route-registry.js");

  assert.match(route, /type:\s*"wiki-lint-research"/);
  assert.match(route, /enqueuePersistedJob\(jobId/);
  assert.match(registry, /executeWorkflowCommand\("workflow\.job\.enqueue"/);
  assert.match(registry, /enqueuePersistedJob:\s*enqueueWorkflowJob/);
  assert.doesNotMatch(registry, /createApiOperationRuntime|createMaintenanceEvidenceProjectionService/);
});

test("relation feedback is owned by the Retrieval contract instead of the API repository", () => {
  const group = read("routes/api-relation-route-group.js");
  const contracts = read("qa/retrieval-projection-contract-service.js");

  assert.doesNotMatch(group, /relation-feedback-service/);
  assert.match(group, /service\.listFeedback/);
  assert.match(group, /service\.recordFeedback/);
  assert.doesNotMatch(group, /createRecommendationRuntime/);
  assert.doesNotMatch(group, /postgresWikiStore/);
  assert.match(contracts, /retrieval\.relation\.feedback\.list/);
  assert.match(contracts, /retrieval\.relation\.feedback\.record/);
});

test("weekly financing production API uses the Reporting contract boundary", () => {
  const registry = read("routes/api-route-registry.js");
  const server = read("server/server-api-router-service.js");
  const reporting = read("report/module.js");
  const registration = registry.match(/weeklyFinancingRoutes:\s*createWeeklyFinancingRoutes\(\{([\s\S]*?)\}\)/);

  assert.ok(registration, "weekly financing route registration should exist");
  assert.match(registration[1], /weeklyFinancingService/);
  assert.doesNotMatch(registration[1], /postgresWikiStore|readState|writeState|openDeepResearchClient/);
  assert.match(server, /weeklyFinancingService:\s*services\.reportingContractService/);
  assert.match(reporting, /reporting\.weekly-financing\.status/);
  assert.match(reporting, /reporting\.weekly-financing\.generate/);
  assert.match(reporting, /reporting\.weekly-financing\.research/);
});

test("entity watch production API uses the Reporting and Delivery contract boundary", () => {
  const group = read("routes/review-inbox-route-group.js");
  const server = read("server/server-api-router-service.js");
  const reporting = read("report/module.js");

  assert.match(group, /injectedEntityWatchService === undefined/);
  assert.match(server, /entityWatchService:\s*services\.reportingContractService/);
  assert.match(reporting, /reporting\.entity-watch\.subscribe/);
  assert.match(reporting, /reporting\.entity-watch\.feed/);
});

test("review inbox production API uses the Control Plane query boundary", () => {
  const group = read("routes/review-inbox-route-group.js");
  const server = read("server/server-api-router-service.js");
  const contracts = read("control-plane/module.js");

  assert.match(group, /injectedReviewInboxService === undefined/);
  assert.match(server, /reviewInboxService:\s*services\.controlPlaneContractServices\.reviewInboxService/);
  assert.match(contracts, /control-plane\.review-inbox\.list/);
});

test("person duplicate review production paths use the Person contract boundary", () => {
  const runtime = read("routes/api-route-runtime-factory.js");
  const server = read("server/server-api-router-service.js");
  const controlPlane = read("server/server-control-plane-capabilities.js");
  const contracts = read("person/module.js");

  assert.match(runtime, /injectedPersonDuplicateReviewService/);
  assert.match(server, /personDuplicateReviewService:\s*services\.personContractService/);
  assert.match(controlPlane, /person\.duplicate-review\.pending/);
  assert.match(controlPlane, /entry\.review-drafts\.list/);
  assert.doesNotMatch(controlPlane, /personDuplicateReviewStateService/);
  assert.doesNotMatch(controlPlane, /readClientStateCore/);
  assert.match(contracts, /person\.duplicate-review\.resolve/);
});

function read(file) {
  return fs.readFileSync(path.join(repoRoot, file), "utf8");
}
