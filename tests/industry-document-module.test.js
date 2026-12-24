"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createApplicationModuleCatalog
} = require("../core/application-module-catalog.js");
const {
  INDUSTRY_DOCUMENT_MODULE_CAPABILITIES,
  createIndustryDocumentModule
} = require("../industry-document/module.js");

test("industry document module assembles its worker from explicit ports", async () => {
  const capability = INDUSTRY_DOCUMENT_MODULE_CAPABILITIES;
  const lifecycle = { activeCount: () => 0 };
  const repository = { readRunnableJobs: async () => [] };
  const runtimeLoader = async () => ({ paperWorkflowService: {} });
  const healthStore = { read: () => ({ status: "running" }), update: async () => {} };
  const received = [];
  const worker = { start: async () => {} };
  const catalog = createApplicationModuleCatalog({
    capabilities: {
      [capability.HEALTH]: healthStore,
      [capability.JOB_LIFECYCLE]: lifecycle,
      [capability.JOB_REPOSITORY]: repository,
      [capability.RUNTIME_LOADER]: runtimeLoader,
      [capability.WORKER_OPTIONS]: {
        concurrency: 2,
        lifecycle: "must-not-override-contract"
      }
    }
  });
  catalog.register(createIndustryDocumentModule({
    createWorkerService: (deps) => {
      received.push(deps);
      return worker;
    }
  }));

  await catalog.start();

  assert.equal(catalog.getCapability(capability.WORKER), worker);
  assert.equal(received[0].lifecycle, lifecycle);
  assert.equal(received[0].persistentJobStore, repository);
  assert.equal(received[0].loadRuntime, runtimeLoader);
  assert.equal(received[0].healthStore, healthStore);
  assert.equal(received[0].concurrency, 2);
  assert.deepEqual(catalog.listContributions("workers"), [{
    module: "industry-document",
    value: { name: "industry-document", service: worker }
  }]);
  assert.deepEqual(await catalog.listContributions("health")[0].value.read(), { status: "running" });
  assert.deepEqual(catalog.describeContracts().map(({ kind, name, role }) => ({ kind, name, role })), [
    { kind: "health", name: "industry-document.worker", role: "reports" },
    { kind: "worker", name: "industry-document.worker", role: "runs" }
  ]);
});

test("industry document module supports a worker without optional health storage", async () => {
  const capability = INDUSTRY_DOCUMENT_MODULE_CAPABILITIES;
  const catalog = createApplicationModuleCatalog({
    capabilities: {
      [capability.JOB_LIFECYCLE]: {},
      [capability.JOB_REPOSITORY]: {},
      [capability.RUNTIME_LOADER]: async () => ({})
    }
  });
  catalog.register(createIndustryDocumentModule({
    createWorkerService: (deps) => ({ deps })
  }));

  await catalog.start();

  assert.equal(catalog.getCapability(capability.WORKER).deps.healthStore, null);
  assert.deepEqual(catalog.listContributions("health"), []);
});
