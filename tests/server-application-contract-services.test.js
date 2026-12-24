"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createServiceContainer } = require("../shared/service-container.js");
const {
  registerApplicationContractServices
} = require("../server/server-application-contract-services.js");

const CONTRACT_SERVICE_NAMES = [
  "qaContractService",
  "researchContractService",
  "overseasResearchContractService",
  "contentGenerationContractService",
  "entryContractService",
  "personContractService",
  "entryPresentationContractService",
  "retrievalProjectionContractServices",
  "automationContractService",
  "legalWorkspaceContractService",
  "reportingContractService"
];

test("server registers every application contract adapter before bootstrap consumes it", () => {
  const container = createServiceContainer();
  const applicationModuleCatalog = { executeContract: async (request) => request };

  registerApplicationContractServices(container, { applicationModuleCatalog });

  for (const serviceName of CONTRACT_SERVICE_NAMES) {
    assert.equal(container.has(serviceName), true, serviceName);
    assert.ok(container.get(serviceName), serviceName);
  }
  assert.equal(container.get("retrievalProjectionContractServices").contentRelationService.isEnabled(), true);
});

test("production bootstrap registers contract services and replaces the legacy router factory", () => {
  const bootstrapSource = fs.readFileSync(
    path.join(__dirname, "..", "server", "server-bootstrap-runtime.js"),
    "utf8"
  );
  const source = fs.readFileSync(
    path.join(__dirname, "..", "server", "server-contract-boundary-composition.js"),
    "utf8"
  );
  const registerContractsAt = source.indexOf("registerApplicationContractServices(container");
  const registerEntryAt = source.indexOf("registerEntryApiServices(container");
  const registerLegalAt = source.indexOf("registerLegalApiServices(container");
  const registerPersonReviewAt = source.indexOf("registerPersonReviewServices(container");
  const registerWeeklyAt = source.indexOf("registerWeeklyFinancingApiServices(container");
  const registerConnectorsAt = source.indexOf("registerConnectorApiServices(container");
  const registerContractRouterAt = source.indexOf("registerApiRouterService(container");
  const resolveRetrievalAt = bootstrapSource.indexOf(
    'container.get("retrievalProjectionContractServices")'
  );
  const bindPresentationAt = bootstrapSource.indexOf(
    'container.get("entryPresentationJobService")'
  );
  const resolveApiRouterAt = bootstrapSource.indexOf('container.get("apiRouter")');

  assert.match(bootstrapSource, /registerServerContractBoundaryServices\(container/);
  assert.ok(registerEntryAt > 0);
  assert.ok(registerLegalAt > registerEntryAt);
  assert.ok(registerPersonReviewAt > registerLegalAt);
  assert.ok(registerWeeklyAt > registerPersonReviewAt);
  assert.ok(registerContractsAt > registerWeeklyAt);
  assert.ok(registerConnectorsAt > registerContractsAt);
  assert.ok(registerContractRouterAt > registerConnectorsAt);
  assert.ok(resolveRetrievalAt > 0);
  assert.ok(bindPresentationAt > resolveRetrievalAt);
  assert.ok(resolveApiRouterAt > bindPresentationAt);
});

test("production auth service receives the retrying auth mutation boundary", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "server", "server-connector-api-services.js"),
    "utf8"
  );

  assert.match(source, /mutateAuthState:\s*stateAccess\.mutateAuthState/);
});
