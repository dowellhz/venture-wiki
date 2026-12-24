"use strict";

function createControlPlaneContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Control Plane application module catalog is required");
  }
  const execute = (kind, name, message = {}) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message
  });
  const operationRunService = Object.freeze({
    listRuns: (options) => execute("query", "control-plane.operation-runs.list", options),
    getRun: (id, options) => execute("query", "control-plane.operation-run.get", { id, options })
  });
  const operationRunCommandService = Object.freeze({
    cancelRun: (id, context) => execute(
      "command", "control-plane.operation-run.cancel", { id, context }
    )
  });
  const maintenanceEvidenceService = Object.freeze({
    listEvidence: (message) => execute(
      "query", "control-plane.maintenance-evidence.list", message
    )
  });
  const tokenUsageService = Object.freeze({
    getSummary: (message) => execute("query", "control-plane.token-usage.summary", message)
  });
  const reviewInboxService = Object.freeze({
    query: (message) => execute("query", "control-plane.review-inbox.list", message)
  });
  const runtimeConfigQueryService = Object.freeze({
    readModelConfig: () => execute("query", "control-plane.model-config.get"),
    readRuntimeConfig: () => execute("query", "control-plane.runtime-config.get"),
    readConsistency: () => execute("query", "control-plane.runtime-config.consistency")
  });
  const runtimeConfigCommandService = Object.freeze({
    updateConfig: (message) => execute("command", "control-plane.runtime-config.update", message),
    testModel: (message) => execute("command", "control-plane.connection-test.model", message),
    testWebSearch: () => execute("command", "control-plane.connection-test.web-search"),
    testChromiumSearch: (message) => execute(
      "command", "control-plane.connection-test.chromium-search", message
    ),
    readChromiumSearchStatus: () => execute("query", "control-plane.chromium-search.status"),
    probeChromiumSearch: (message) => execute("command", "control-plane.chromium-search.probe", message),
    testOpenDeepResearch: () => execute(
      "command", "control-plane.connection-test.open-deep-research"
    )
  });
  return Object.freeze({
    maintenanceEvidenceService,
    operationRunService,
    operationRunCommandService,
    reviewInboxService,
    runtimeConfigCommandService,
    runtimeConfigQueryService,
    tokenUsageService
  });
}

module.exports = { createControlPlaneContractAdapter };
