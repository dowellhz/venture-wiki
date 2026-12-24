"use strict";

const {
  createPostgresUsCompanyDiscoveryEventRepository
} = require("./postgres-us-company-discovery-event-repository.js");
const {
  createPostgresUsCompanyDiscoveryEntityRepository
} = require("./postgres-us-company-discovery-entity-repository.js");
const {
  createPostgresUsCompanyDiscoveryTelemetryRepository
} = require("./postgres-us-company-discovery-telemetry-repository.js");

function createPostgresUsCompanyDiscoveryEventStore(deps = {}) {
  return {
    ...createPostgresUsCompanyDiscoveryEventRepository(deps),
    ...createPostgresUsCompanyDiscoveryEntityRepository(deps),
    ...createPostgresUsCompanyDiscoveryTelemetryRepository(deps)
  };
}

module.exports = { createPostgresUsCompanyDiscoveryEventStore };
