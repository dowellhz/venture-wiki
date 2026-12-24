"use strict";

const {
  createRuntimeConfigCommandService
} = require("../operations/runtime-config-command-service.js");
const {
  createRuntimeConfigQueryService
} = require("../operations/runtime-config-query-service.js");
const { createControlPlaneContractAdapter } = require("./server-control-plane-contract-adapter.js");

function registerControlPlaneApiServices(container, deps = {}) {
  const {
    appendAuditEvent,
    checkRuntimeConfigConsistency,
    envFile,
    getEditableRuntimeConfig,
    getModelConfig,
    getRuntimeCrawlerConfig,
    updateRuntimeEnvConfig
  } = deps;
  return container
    .register("controlPlaneRuntimeConfigQueryPort", ({ crawlerService }) => (
      createRuntimeConfigQueryService({
        getModelConfig,
        getEditableRuntimeConfig,
        getRuntimeCrawlerConfig,
        checkRuntimeConfigConsistency: () => checkRuntimeConfigConsistency(envFile),
        readCrawlerStatuses: () => crawlerService?.getStartupSiteSearchStatuses?.() || {}
      })
    ), ["crawlerService"])
    .register("controlPlaneRuntimeConfigCommandPort", (services) => (
      createRuntimeConfigCommandService({
        updateRuntimeConfig: (payload) => updateRuntimeEnvConfig(envFile, payload),
        runtimeConfigQueryService: services.controlPlaneRuntimeConfigQueryPort,
        modelConnectionService: services.modelConnectionService,
        chromiumSearchAdminClient: services.chromiumSearchAdminClient,
        openDeepResearchClient: services.openDeepResearchClient,
        feishuLongConnectionService: services.feishuLongConnectionService,
        audit: { record: appendAuditEvent }
      })
    ), [
      "controlPlaneRuntimeConfigQueryPort",
      "modelConnectionService",
      "chromiumSearchAdminClient",
      "openDeepResearchClient",
      "feishuLongConnectionService"
    ])
    .register("controlPlaneContractServices", ({ applicationModuleCatalog }) => (
      createControlPlaneContractAdapter({ applicationModuleCatalog })
    ), ["applicationModuleCatalog"]);
}

module.exports = { registerControlPlaneApiServices };
