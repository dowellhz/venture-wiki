"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createContentWorkerCapabilityRuntime
} = require("../scripts/content-worker-capability-runtime.js");

function createCoreRuntime() {
  return {
    lifecycle: {},
    persistentJobStore: {},
    postgresWikiStore: { query: async () => ({ rows: [] }) },
    appendAuditEvent: async () => {}
  };
}

test("content capability runtime remains inert when optional owners are disabled", () => {
  const runtime = createContentWorkerCapabilityRuntime({
    selection: { capabilities: {} },
    coreRuntime: createCoreRuntime(),
    readPositiveIntEnv: (_name, fallback) => fallback,
    loadRuntime: async () => ({})
  });
  assert.equal(runtime.createRunner({ type: "entry-presentation-generate" }), null);
  assert.deepEqual(runtime.schedulers, []);
});

test("content capability runtime delegates optional jobs and reconciliation", async () => {
  const calls = [];
  const workerFactory = (name) => (options) => ({
    createRunner: (job) => job.type === name ? async () => name : null,
    reconcileIfDue: async () => calls.push(`${name}:reconcile`),
    options
  });
  const runtime = createContentWorkerCapabilityRuntime({
    selection: { capabilities: { entryPresentation: true, industryDocument: true } },
    coreRuntime: createCoreRuntime(),
    dataDir: "/fixtures/content-worker-capability-test",
    readPositiveIntEnv: (_name, fallback) => fallback,
    loadRuntime: async () => ({ base: true }),
    factories: {
      createPresentationRuntime: () => ({ reconciliationService: { reconcile: async () => {} } }),
      createPresentationWorker: workerFactory("entry-presentation-generate"),
      extendIndustryRuntime: (value) => value,
      createIndustryWorker: workerFactory("industry-paper-analysis"),
      createPaperReconciliation: () => ({ reconcile: async () => {} }),
      createPaperStore: () => ({})
    }
  });

  assert.equal(await runtime.createRunner({ type: "entry-presentation-generate" })(), "entry-presentation-generate");
  assert.equal(await runtime.createRunner({ type: "industry-paper-analysis" })(), "industry-paper-analysis");
  await Promise.all(runtime.schedulers.map((scheduler) => scheduler.runIfDue()));
  assert.deepEqual(calls, ["entry-presentation-generate:reconcile", "industry-paper-analysis:reconcile"]);
});
