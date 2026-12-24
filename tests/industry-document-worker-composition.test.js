"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  INDUSTRY_DOCUMENT_MODULE_CAPABILITIES,
  createIndustryDocumentModule
} = require("../industry-document/module.js");
const {
  composeIndustryDocumentWorkerModules
} = require("../scripts/industry-document-worker-composition.js");

test("industry document worker composition registers and starts its domain module", async () => {
  const capability = INDUSTRY_DOCUMENT_MODULE_CAPABILITIES;
  const worker = { start: async () => {} };
  const catalog = await composeIndustryDocumentWorkerModules({
    capabilities: {
      [capability.JOB_LIFECYCLE]: {},
      [capability.JOB_REPOSITORY]: {},
      [capability.RUNTIME_LOADER]: async () => ({})
    },
    module: createIndustryDocumentModule({
      createWorkerService: () => worker
    })
  });

  assert.equal(catalog.getCapability(capability.WORKER), worker);
  assert.deepEqual(catalog.describe(), [{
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
      {
        kind: "worker",
        name: "industry-document.worker",
        version: 1,
        role: "runs",
        schemaId: "industry-document.worker.v1"
      },
      {
        kind: "health",
        name: "industry-document.worker",
        version: 1,
        role: "reports",
        schemaId: "industry-document.worker.v1"
      }
    ],
    status: "started"
  }]);
});
