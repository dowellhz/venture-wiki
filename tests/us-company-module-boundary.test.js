const assert = require("node:assert/strict");
const test = require("node:test");

test("US company module exposes route and radar service boundaries", () => {
  const { createUsCompanyRoutes, createUsCompanyRadarRoutes } = require("../us-company/index.js");
  const { createUsCompanyRadarService, createUsCompanyRadarAdminService } = require("../us-company/radar-service.js");
  const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");
  const { createUsCompanyDiscoveryService } = require("../us-company/discovery-service.js");
  const { buildUsCompanyEnrichmentQueries } = require("../us-company/search-query-builder.js");
  const { evaluateUsCompanyCandidate } = require("../us-company/decision-service.js");

  assert.equal(typeof createUsCompanyRoutes, "function");
  assert.equal(createUsCompanyRadarRoutes, createUsCompanyRoutes);
  assert.equal(typeof createUsCompanyRadarService, "function");
  assert.equal(createUsCompanyRadarService, createUsCompanyRadarAdminService);
  assert.equal(typeof createUsCompanyEnrichmentService, "function");
  assert.equal(typeof createUsCompanyDiscoveryService, "function");
  assert.equal(typeof buildUsCompanyEnrichmentQueries, "function");
  assert.equal(typeof evaluateUsCompanyCandidate, "function");
});
