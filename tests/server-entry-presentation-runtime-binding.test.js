"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { registerConnectorApiServices } = require("../server/server-connector-api-services.js");
const { createServiceContainer } = require("../shared/service-container.js");

test("server binds the presentation job service to the deferred application port", () => {
  const container = createServiceContainer();
  const runtimeRefs = {};
  const postgresWikiStore = {
    isEnabled: () => true,
    markEntryPresentationsStale: async () => 0,
    readEntryPresentation: async () => null,
    readEntryPresentationCandidates: async () => [],
    readLatestEntryPresentation: async () => null,
    upsertEntryPresentation: async (presentation) => presentation
  };
  container.register("postgresWikiStore", () => postgresWikiStore);

  registerConnectorApiServices(container, {
    paths: { dataDir: "/fixtures/enterprise-wiki-presentation-binding", rootDir: "/repo" },
    stateAccess: {
      isPostgresStorageEnabled: () => true,
      readEntryPdfBundle: async () => ({ entry: null }),
      readState: async () => ({})
    },
    runtimeRefs,
    appendAuditEvent: async () => {},
    lifecycle: { enqueuePersistedJob: async () => ({ ok: true }) },
    now: () => "2026-10-06T00:00:00.000Z"
  });

  const service = container.get("entryPresentationJobService");

  assert.equal(runtimeRefs.entryPresentationJobService, service);
  assert.equal(typeof service.ensurePresentation, "function");
});
