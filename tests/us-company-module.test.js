"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createApplicationModuleCatalog
} = require("../core/application-module-catalog.js");
const {
  US_COMPANY_MODULE_CAPABILITIES,
  createUsCompanyModule
} = require("../us-company/module.js");

test("US company module assembles the radar service from declared capabilities", async () => {
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const state = { read: async () => ({}), write: async () => {} };
  const discovery = { run: async () => ({}) };
  const enrichment = { enrichCandidate: async () => ({}) };
  const fundingParticipantReview = { reviewCandidate: async (candidate) => ({ ok: true, candidate }) };
  const repository = {
    isEnabled: () => true,
    readRecentUsCompanyRadarRuns: async (limit) => [{ id: "run_1", limit }]
  };
  const identity = { resolveBeforeCreate: async () => ({ ok: true }) };
  const received = [];
  const admin = { getStatus: async () => ({ ok: true }) };
  const catalog = createApplicationModuleCatalog({
    capabilities: {
      [capability.STATE]: state,
      [capability.DISCOVERY]: discovery,
      [capability.ENRICHMENT]: enrichment,
      [capability.FUNDING_PARTICIPANT_REVIEW]: fundingParticipantReview,
      [capability.IDENTITY]: identity,
      [capability.REPOSITORY]: repository,
      [capability.AUDIT]: { record: async () => {} }
    }
  });
  catalog.register(createUsCompanyModule({
    createAdminService: (deps) => {
      received.push(deps);
      return admin;
    }
  }));

  await catalog.start();

  assert.equal(catalog.getCapability(capability.ADMIN), admin);
  assert.equal(received[0].readState, state.read);
  assert.equal(received[0].writeState, state.write);
  assert.equal(received[0].discoveryService, discovery);
  assert.equal(received[0].enrichmentService, enrichment);
  assert.equal(received[0].fundingParticipantReviewService, fundingParticipantReview);
  assert.equal(received[0].entityIdentityService, identity);
  assert.equal(received[0].postgresWikiStore, repository);
  assert.deepEqual(catalog.listContributions("health"), [{
    module: "us-company",
    value: {
      name: "us-company-radar",
      read: catalog.listContributions("health")[0].value.read
    }
  }]);
  assert.deepEqual(await catalog.listContributions("health")[0].value.read(), { ok: true });
  assert.deepEqual(catalog.describeContracts().map(({ kind, name, role }) => ({ kind, name, role })), [
    { kind: "health", name: "us-company.radar", role: "reports" },
    { kind: "query", name: "us-company.radar.runs", role: "handles" },
    { kind: "query", name: "us-company.radar.status", role: "handles" }
  ]);
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "us-company.radar.runs",
    version: 1,
    message: { limit: 12 }
  }), [{ id: "run_1", limit: 12 }]);
  const routeFactory = catalog.listContributions("api-route-factories")[0].value;
  assert.equal(routeFactory.id, "us-company.protected");
  assert.equal(routeFactory.replaces, "us-company.protected");
});

test("US company module can start with memory-only required ports", async () => {
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const catalog = createApplicationModuleCatalog({
    capabilities: {
      [capability.STATE]: {
        read: async () => ({ candidates: [] }),
        write: async (value) => value
      },
      [capability.DISCOVERY]: {},
      [capability.ENRICHMENT]: {}
    }
  });
  catalog.register(createUsCompanyModule({
    createAdminService: (deps) => ({
      deps,
      getStatus: async () => ({ candidates: [] })
    })
  }));

  await catalog.start();
  const admin = catalog.getCapability(capability.ADMIN);
  assert.equal(admin.deps.postgresWikiStore, null);
  assert.equal(admin.deps.readIngestJob, null);
  assert.equal(admin.deps.searchPort, null);
  assert.deepEqual(await admin.getStatus(), { candidates: [] });
});
