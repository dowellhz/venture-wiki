"use strict";

const { buildCoreClientStateViewModel } = require("../entry/client-state-view-model-service.js");
const {
  createPersonDuplicateMergeService
} = require("../person/services/person-duplicate-merge-service.js");
const {
  createPersonDuplicateReviewStateService
} = require("../person/services/person-duplicate-review-state-service.js");

function registerPersonReviewServices(container, {
  appendAuditEvent,
  now,
  runtimeRefs,
  stateAccess
} = {}) {
  return container.register("personDuplicateReviewStateService", () => {
    const configuredPostgresWikiStore = runtimeRefs?.postgresWikiStore || null;
    const postgresWikiStore = configuredPostgresWikiStore?.isEnabled?.() === false
      ? null
      : configuredPostgresWikiStore;
    const personDuplicateMergeService = postgresWikiStore
      ? createPersonDuplicateMergeService({ postgresWikiStore, now })
      : null;
    let service;
    service = createPersonDuplicateReviewStateService({
      postgresWikiStore,
      personDuplicateMergeService,
      appendAuditEvent,
      readClientStateForResponse: async () => service.attachReviewState(
        buildCoreClientStateViewModel(await stateAccess.readClientStateCore())
      )
    });
    return service;
  });
}

module.exports = { registerPersonReviewServices };
