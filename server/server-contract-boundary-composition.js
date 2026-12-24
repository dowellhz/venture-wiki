"use strict";

const {
  checkRuntimeConfigConsistency,
  getEditableRuntimeConfig,
  getModelConfig,
  updateRuntimeEnvConfig
} = require("../shared/runtime-config.js");
const {
  registerApplicationContractServices
} = require("./server-application-contract-services.js");
const { registerConnectorApiServices } = require("./server-connector-api-services.js");
const { registerControlPlaneApiServices } = require("./server-control-plane-api-services.js");
const { registerApiRouterService } = require("./server-api-router-service.js");
const { registerEntryApiServices } = require("./server-entry-api-services.js");
const { registerLegalApiServices } = require("./server-legal-api-services.js");
const { registerPersonReviewServices } = require("./server-person-review-services.js");
const {
  registerWeeklyFinancingApiServices
} = require("./server-weekly-financing-api-services.js");

function registerServerContractBoundaryServices(container, deps = {}) {
  registerControlPlaneApiServices(container, {
    appendAuditEvent: deps.appendAuditEvent,
    checkRuntimeConfigConsistency,
    envFile: deps.paths.envFile,
    getEditableRuntimeConfig,
    getModelConfig,
    getRuntimeCrawlerConfig: deps.runtimeConfig.getRuntimeCrawlerConfig,
    updateRuntimeEnvConfig
  });
  registerEntryApiServices(container, deps);
  registerLegalApiServices(container, deps);
  registerPersonReviewServices(container, deps);
  registerWeeklyFinancingApiServices(container, deps);
  registerApplicationContractServices(container, {
    applicationModuleCatalog: deps.applicationModuleCatalog
  });
  registerConnectorApiServices(container, deps);
  registerApiRouterService(container, deps);
  return container;
}

module.exports = { registerServerContractBoundaryServices };
