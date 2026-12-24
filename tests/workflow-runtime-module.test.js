"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createApplicationModuleCatalog
} = require("../core/application-module-catalog.js");
const {
  WORKFLOW_RUNTIME_MODULE_CAPABILITIES,
  createWorkflowRuntimeModule
} = require("../workflow-runtime/module.js");

test("workflow runtime module assembles the dispatcher from narrow durable message ports", async () => {
  const capability = WORKFLOW_RUNTIME_MODULE_CAPABILITIES;
  const outboxStore = { claimEvents: async () => [], markDelivered: async () => {}, markFailed: async () => {} };
  const inboxStore = { claimEffect: async () => {}, completeEffect: async () => {}, releaseEffect: async () => {} };
  const subscriptions = { getSubscribers: () => [] };
  const received = [];
  const dispatcher = { drainOnce: async () => ({ ok: true }) };
  const catalog = createApplicationModuleCatalog({ capabilities: {
    [capability.OUTBOX]: outboxStore,
    [capability.INBOX]: inboxStore,
    [capability.SUBSCRIPTIONS]: subscriptions,
    [capability.CONFIG]: { retryPolicy: { maxAttempts: 4 } }
  } });
  catalog.register(createWorkflowRuntimeModule({
    createDispatcher: (deps) => { received.push(deps); return dispatcher; }
  }));

  await catalog.start();

  assert.equal(catalog.getCapability(capability.DISPATCHER), dispatcher);
  assert.equal(received[0].outboxStore, outboxStore);
  assert.equal(received[0].inboxStore, inboxStore);
  assert.equal(received[0].subscriptionRegistry, subscriptions);
  assert.deepEqual(received[0].retryPolicy, { maxAttempts: 4 });
  assert.deepEqual(catalog.listContributions("workers"), [{
    module: "workflow-runtime",
    value: { name: "workflow-runtime.outbox-dispatcher", service: dispatcher }
  }]);
});

test("workflow runtime API role exposes versioned persistent job control contracts", async () => {
  const capability = WORKFLOW_RUNTIME_MODULE_CAPABILITIES;
  const calls = [];
  const catalog = createApplicationModuleCatalog({ capabilities: {
    [capability.JOB_CONTROL]: {
      cancel: async (message) => { calls.push(["cancel", message.jobId]); return { ok: true }; },
      cleanup: async (message) => { calls.push(["cleanup", message.maxCompleted]); return { ok: true }; },
      enqueue: async (message) => { calls.push(["enqueue", message.jobId]); return { ok: true }; },
      readStatus: async (message) => { calls.push(["status", message.jobId]); return { ok: true, status: "queued" }; }
    }
  } });
  catalog.register(createWorkflowRuntimeModule({ role: "job-control" }));
  await catalog.start();

  assert.deepEqual(await catalog.executeContract({
    kind: "command", name: "workflow.job.enqueue", version: 1,
    message: { jobId: "job_1", type: "entry-regenerate", payload: {} }
  }), { ok: true });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "workflow.job.status", version: 1,
    message: { jobId: "job_1" }
  }), { ok: true, status: "queued" });
  assert.deepEqual(await catalog.executeContract({
    kind: "command", name: "workflow.job.cancel", version: 1,
    message: { jobId: "job_1" }
  }), { ok: true });
  assert.deepEqual(await catalog.executeContract({
    kind: "command", name: "workflow.job.cleanup", version: 1,
    message: { maxCompleted: 10 }
  }), { ok: true });
  assert.deepEqual(calls, [
    ["enqueue", "job_1"],
    ["status", "job_1"],
    ["cancel", "job_1"],
    ["cleanup", 10]
  ]);
});

test("workflow runtime rejects unknown runtime roles", () => {
  assert.throws(
    () => createWorkflowRuntimeModule({ role: "api-and-dispatcher" }),
    /Unsupported workflow runtime role/
  );
});
