"use strict";

const { defineApplicationModule } = require("../core/application-module.js");

const CONTROL_PLANE_MODULE_CAPABILITIES = Object.freeze({
  MAINTENANCE_EVIDENCE: "control-plane.maintenance-evidence",
  OPERATION_RUNS: "control-plane.operation-runs",
  REVIEW_INBOX: "control-plane.review-inbox",
  RUNTIME_CONFIG_ADMIN: "control-plane.runtime-config-admin",
  RUNTIME_CONFIG_QUERY: "control-plane.runtime-config-query",
  TOKEN_USAGE: "control-plane.token-usage",
  STATUS_READER: "control-plane.system-status-reader",
  SERVICE: "control-plane.service"
});

function createControlPlaneModule() {
  const capability = CONTROL_PLANE_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "control-plane",
    version: "1",
    requires: [capability.STATUS_READER],
    optional: [
      capability.MAINTENANCE_EVIDENCE,
      capability.OPERATION_RUNS,
      capability.REVIEW_INBOX,
      capability.RUNTIME_CONFIG_ADMIN,
      capability.RUNTIME_CONFIG_QUERY,
      capability.TOKEN_USAGE
    ],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "control-plane.system-status", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.operation-runs.list", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.operation-run.get", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.operation-run.cancel", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.maintenance-evidence.list", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.review-inbox.list", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.model-config.get", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.runtime-config.get", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.runtime-config.consistency", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.runtime-config.update", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.connection-test.model", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.connection-test.web-search", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.connection-test.chromium-search", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.chromium-search.status", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.chromium-search.probe", version: 1, role: "handles" },
      { kind: "command", name: "control-plane.connection-test.open-deep-research", version: 1, role: "handles" },
      { kind: "query", name: "control-plane.token-usage.summary", version: 1, role: "handles" }
    ],
    create: (context) => {
      const readStatus = context[capability.STATUS_READER];
      if (typeof readStatus !== "function") {
        throw new Error("Control Plane system status reader unavailable");
      }
      const operationRuns = context[capability.OPERATION_RUNS]
        ? assertOperationRunPort(context[capability.OPERATION_RUNS])
        : null;
      const maintenanceEvidence = context[capability.MAINTENANCE_EVIDENCE];
      if (maintenanceEvidence && typeof maintenanceEvidence.listEvidence !== "function") {
        throw new Error("Control Plane maintenance evidence port unavailable");
      }
      const tokenUsage = context[capability.TOKEN_USAGE];
      const reviewInbox = context[capability.REVIEW_INBOX];
      if (reviewInbox && typeof reviewInbox.query !== "function") {
        throw new Error("Control Plane review inbox port unavailable");
      }
      if (tokenUsage && typeof tokenUsage.getSummary !== "function") {
        throw new Error("Control Plane token usage port unavailable");
      }
      const runtimeConfig = context[capability.RUNTIME_CONFIG_QUERY]
        ? assertRuntimeConfigPort(context[capability.RUNTIME_CONFIG_QUERY])
        : null;
      const runtimeConfigAdmin = context[capability.RUNTIME_CONFIG_ADMIN]
        ? assertRuntimeConfigAdminPort(context[capability.RUNTIME_CONFIG_ADMIN])
        : null;
      const service = Object.freeze({
        readSystemStatus: () => readStatus(),
        ...(operationRuns ? {
          listOperationRuns: (message) => operationRuns.listRuns(message),
          getOperationRun: (message = {}) => operationRuns.getRun(message.id, message.options),
          cancelOperationRun: (message = {}) => operationRuns.cancelRun(message.id, message.context)
        } : {}),
        ...(maintenanceEvidence ? {
          listMaintenanceEvidence: (message) => maintenanceEvidence.listEvidence(message)
        } : {}),
        ...(reviewInbox ? {
          listReviewInbox: (message) => reviewInbox.query(message)
        } : {}),
        ...(tokenUsage ? {
          readTokenUsageSummary: (message) => tokenUsage.getSummary(message)
        } : {}),
        ...(runtimeConfig ? {
          readModelConfig: () => runtimeConfig.readModelConfig(),
          readRuntimeConfig: () => runtimeConfig.readRuntimeConfig(),
          readRuntimeConfigConsistency: () => runtimeConfig.readConsistency()
        } : {}),
        ...(runtimeConfigAdmin ? {
          updateRuntimeConfig: (message) => runtimeConfigAdmin.updateConfig(message),
          testModelConnection: (message) => runtimeConfigAdmin.testModel(message),
          testWebSearchConnection: () => runtimeConfigAdmin.testWebSearch(),
          testChromiumSearchConnection: (message) => runtimeConfigAdmin.testChromiumSearch(message),
          readChromiumSearchStatus: () => runtimeConfigAdmin.readChromiumSearchStatus(),
          probeChromiumSearch: (message) => runtimeConfigAdmin.probeChromiumSearch(message),
          testOpenDeepResearchConnection: () => runtimeConfigAdmin.testOpenDeepResearch()
        } : {})
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          {
            kind: "query",
            name: "control-plane.system-status",
            version: 1,
            handler: service.readSystemStatus
          },
          ...(operationRuns ? [
            {
              kind: "query",
              name: "control-plane.operation-runs.list",
              version: 1,
              handler: service.listOperationRuns
            },
            {
              kind: "query",
              name: "control-plane.operation-run.get",
              version: 1,
              handler: service.getOperationRun
            },
            {
              kind: "command",
              name: "control-plane.operation-run.cancel",
              version: 1,
              handler: service.cancelOperationRun
            }
          ] : []),
          ...(maintenanceEvidence ? [{
            kind: "query",
            name: "control-plane.maintenance-evidence.list",
            version: 1,
            handler: service.listMaintenanceEvidence
          }] : []),
          ...(reviewInbox ? [{
            kind: "query",
            name: "control-plane.review-inbox.list",
            version: 1,
            handler: service.listReviewInbox
          }] : []),
          ...(tokenUsage ? [{
            kind: "query",
            name: "control-plane.token-usage.summary",
            version: 1,
            handler: service.readTokenUsageSummary
          }] : []),
          ...(runtimeConfig ? [{
            kind: "query",
            name: "control-plane.model-config.get",
            version: 1,
            handler: service.readModelConfig
          }, {
            kind: "query",
            name: "control-plane.runtime-config.get",
            version: 1,
            handler: service.readRuntimeConfig
          }, {
            kind: "query",
            name: "control-plane.runtime-config.consistency",
            version: 1,
            handler: service.readRuntimeConfigConsistency
          }] : []),
          ...(runtimeConfigAdmin ? [{
            kind: "command",
            name: "control-plane.runtime-config.update",
            version: 1,
            handler: service.updateRuntimeConfig
          }, {
            kind: "command",
            name: "control-plane.connection-test.model",
            version: 1,
            handler: service.testModelConnection
          }, {
            kind: "command",
            name: "control-plane.connection-test.web-search",
            version: 1,
            handler: service.testWebSearchConnection
          }, {
            kind: "command",
            name: "control-plane.connection-test.chromium-search",
            version: 1,
            handler: service.testChromiumSearchConnection
          }, {
            kind: "query",
            name: "control-plane.chromium-search.status",
            version: 1,
            handler: service.readChromiumSearchStatus
          }, {
            kind: "command",
            name: "control-plane.chromium-search.probe",
            version: 1,
            handler: service.probeChromiumSearch
          }, {
            kind: "command",
            name: "control-plane.connection-test.open-deep-research",
            version: 1,
            handler: service.testOpenDeepResearchConnection
          }] : [])
        ]
      };
    }
  });
}

function assertRuntimeConfigPort(port) {
  for (const method of ["readModelConfig", "readRuntimeConfig", "readConsistency"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Control Plane runtime config port unavailable: ${method}`);
    }
  }
  return port;
}

function assertRuntimeConfigAdminPort(port) {
  for (const method of [
    "updateConfig",
    "testModel",
    "testWebSearch",
    "testChromiumSearch",
    "readChromiumSearchStatus",
    "probeChromiumSearch",
    "testOpenDeepResearch"
  ]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Control Plane runtime config admin port unavailable: ${method}`);
    }
  }
  return port;
}

function assertOperationRunPort(port) {
  for (const method of ["listRuns", "getRun", "cancelRun"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Control Plane operation run port unavailable: ${method}`);
    }
  }
  return port;
}

module.exports = { CONTROL_PLANE_MODULE_CAPABILITIES, createControlPlaneModule };
