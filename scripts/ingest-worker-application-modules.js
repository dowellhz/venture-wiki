"use strict";

const { composeApplicationModules } = require("../core/application-composition.js");
const {
  ENTITY_IDENTITY_MODULE_CAPABILITIES,
  createEntityIdentityModule
} = require("../identity/module.js");
const { createQaContractAdapter } = require("../qa/qa-contract-adapter.js");
const {
  RETRIEVAL_QA_MODULE_CAPABILITIES,
  createRetrievalQaModule
} = require("../qa/module.js");

async function createIngestWorkerApplicationModules({ qaEngine, identityRepository } = {}) {
  const applicationModuleCatalog = await composeApplicationModules({
    capabilities: {
      [RETRIEVAL_QA_MODULE_CAPABILITIES.ENGINE]: qaEngine,
      [ENTITY_IDENTITY_MODULE_CAPABILITIES.REPOSITORY]: identityRepository
    },
    modules: [createRetrievalQaModule(), createEntityIdentityModule()]
  });
  return Object.freeze({
    applicationModuleCatalog,
    qaContractService: createQaContractAdapter({ applicationModuleCatalog }),
    resolveEntityBeforeCreate: identityRepository?.isEnabled?.()
      ? (message) => applicationModuleCatalog.executeContract({
          kind: "command",
          name: "identity.resolve-before-create",
          version: 1,
          message
        })
      : null
  });
}

module.exports = { createIngestWorkerApplicationModules };
