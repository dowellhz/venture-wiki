"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createServiceContainer } = require("../shared/service-container.js");
const { registerEntryApiServices } = require("../server/server-entry-api-services.js");
const { registerLegalApiServices } = require("../server/server-legal-api-services.js");
const {
  registerWeeklyFinancingApiServices
} = require("../server/server-weekly-financing-api-services.js");

test("server registers deferred Entry, Legal and Reporting capability targets", () => {
  const container = createServiceContainer();
  const postgresWikiStore = {
    isEnabled: () => true,
    readCompanyDirectoryTaxonomy: async () => []
  };
  container
    .registerValue("applicationModuleCatalog", { executeContract: async () => ({ ok: true }) })
    .registerValue("crawlerService", {})
    .registerValue("documentExtractionService", {})
    .registerValue("embeddingRagService", {})
    .registerValue("eventBus", {})
    .registerValue("legalDocumentStore", {})
    .registerValue("modelAnalysisService", {})
    .registerValue("postgresWikiStore", postgresWikiStore)
    .registerValue("rerankerService", {});
  const deps = {
    appendAuditEvent: async () => {},
    paths: { rootDir: "/tmp/enterprise-wiki-test", dataDir: "/tmp/enterprise-wiki-test/data" },
    stateAccess: {
      readClientState: async () => ({}),
      readState: async () => ({}),
      writeState: async () => ({})
    }
  };

  registerEntryApiServices(container, deps);
  registerLegalApiServices(container, deps);
  registerWeeklyFinancingApiServices(container, deps);

  assert.equal(typeof container.get("entryVersionApiService").updateEntry, "function");
  assert.equal(typeof container.get("legalDocumentService").listCollections, "function");
  assert.equal(typeof container.get("weeklyFinancingService").getStatus, "function");
});

test("API registry routes Legal requests through the registered contract service", async () => {
  const source = await require("node:fs/promises").readFile(
    require("node:path").join(__dirname, "../routes/api-route-registry.js"),
    "utf8"
  );

  assert.match(source, /operationRunService, operationRunCommandService, maintenanceEvidenceService,\s*legalDocumentService/);
  assert.match(source, /legalDocumentRoutes: createLegalDocumentRoutes\(\{[\s\S]*?legalDocumentService,/);
});
