"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const {
  createIndustryDocumentWorkerService
} = require("./industry-document-worker-service.js");

const INDUSTRY_DOCUMENT_MODULE_CAPABILITIES = Object.freeze({
  HEALTH: "industry-document.worker-health",
  JOB_LIFECYCLE: "platform.jobs.lifecycle",
  JOB_REPOSITORY: "platform.jobs.repository",
  RUNTIME_LOADER: "industry-document.runtime-loader",
  WORKER: "industry-document.worker",
  WORKER_OPTIONS: "industry-document.worker-options"
});

function createIndustryDocumentModule({
  createWorkerService = createIndustryDocumentWorkerService
} = {}) {
  const capability = INDUSTRY_DOCUMENT_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "industry-document",
    version: "1",
    requires: [
      capability.JOB_LIFECYCLE,
      capability.JOB_REPOSITORY,
      capability.RUNTIME_LOADER
    ],
    optional: [capability.HEALTH, capability.WORKER_OPTIONS],
    provides: [capability.WORKER],
    contracts: [
      { kind: "worker", name: "industry-document.worker", version: 1, role: "runs" },
      { kind: "health", name: "industry-document.worker", version: 1, role: "reports" }
    ],
    create: (context) => {
      const options = context[capability.WORKER_OPTIONS] || {};
      const healthStore = context[capability.HEALTH] || null;
      const worker = createWorkerService({
        ...options,
        lifecycle: context[capability.JOB_LIFECYCLE],
        persistentJobStore: context[capability.JOB_REPOSITORY],
        loadRuntime: context[capability.RUNTIME_LOADER],
        healthStore
      });
      const health = healthStore?.read
        ? { name: "industry-document-worker", read: () => healthStore.read() }
        : [];
      return {
        capabilities: { [capability.WORKER]: worker },
        contributions: {
          health,
          workers: { name: "industry-document", service: worker }
        }
      };
    }
  });
}

module.exports = {
  INDUSTRY_DOCUMENT_MODULE_CAPABILITIES,
  createIndustryDocumentModule
};
