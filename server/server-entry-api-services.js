"use strict";

const {
  createEntryVersionApiServiceWithDirectoryUpdates
} = require("../routes/entry-version-api-service-factory.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");

function registerEntryApiServices(container, {
  appendAuditEvent,
  stateAccess
} = {}) {
  return container.register("entryVersionApiService", ({
    applicationModuleCatalog,
    eventBus,
    modelAnalysisService,
    postgresWikiStore
  }) => createEntryVersionApiServiceWithDirectoryUpdates({
    appendAuditEvent,
    postgresWikiStore,
    readClientState: stateAccess.readClientState,
    eventBus,
    modelAnalysisService,
    investmentFieldTaxonomy,
    resolveEntityBeforeCreate: (message) => applicationModuleCatalog.executeContract({
      kind: "command",
      name: "identity.resolve-before-create",
      version: 1,
      message
    })
  }), ["applicationModuleCatalog", "eventBus", "modelAnalysisService", "postgresWikiStore"]);
}

module.exports = { registerEntryApiServices };
