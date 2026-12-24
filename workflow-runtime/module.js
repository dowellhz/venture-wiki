"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { createOutboxDispatcherService } = require("./outbox-dispatcher-service.js");

const WORKFLOW_RUNTIME_MODULE_CAPABILITIES = Object.freeze({
  CLOCK: "platform.clock",
  CONFIG: "workflow-runtime.dispatcher-config",
  CONTROL_SERVICE: "workflow-runtime.job-control-service",
  DISPATCHER: "workflow-runtime.outbox-dispatcher",
  INBOX: "workflow-runtime.inbox-store",
  JOB_CONTROL: "workflow-runtime.job-control",
  LOGGER: "platform.logger",
  OUTBOX: "workflow-runtime.outbox-store",
  SUBSCRIPTIONS: "workflow-runtime.event-subscriptions"
});

function createWorkflowRuntimeModule({
  createDispatcher = createOutboxDispatcherService,
  role = "dispatcher"
} = {}) {
  const capability = WORKFLOW_RUNTIME_MODULE_CAPABILITIES;
  if (role === "job-control") return createJobControlModule(capability);
  if (role !== "dispatcher") throw new Error(`Unsupported workflow runtime role: ${role}`);
  return defineApplicationModule({
    name: "workflow-runtime",
    version: "1",
    requires: [capability.OUTBOX, capability.INBOX, capability.SUBSCRIPTIONS],
    optional: [capability.CLOCK, capability.CONFIG, capability.LOGGER],
    provides: [capability.DISPATCHER],
    contracts: [
      { kind: "event", name: "entry.published", version: 1, role: "subscribes" },
      { kind: "event", name: "entry.updated", version: 1, role: "subscribes" },
      { kind: "worker", name: "workflow-runtime.outbox-dispatcher", version: 1, role: "runs" }
    ],
    create: (context) => {
      const config = context[capability.CONFIG] || {};
      const dispatcher = createDispatcher({
        outboxStore: context[capability.OUTBOX],
        inboxStore: context[capability.INBOX],
        subscriptionRegistry: context[capability.SUBSCRIPTIONS],
        retryPolicy: config.retryPolicy,
        clock: context[capability.CLOCK],
        logger: context[capability.LOGGER]
      });
      return {
        capabilities: { [capability.DISPATCHER]: dispatcher },
        contributions: {
          workers: { name: "workflow-runtime.outbox-dispatcher", service: dispatcher }
        }
      };
    }
  });
}

function createJobControlModule(capability) {
  return defineApplicationModule({
    name: "workflow-runtime",
    version: "1",
    requires: [capability.JOB_CONTROL],
    provides: [capability.CONTROL_SERVICE],
    contracts: [
      { kind: "command", name: "workflow.job.cancel", version: 1, role: "handles" },
      { kind: "command", name: "workflow.job.cleanup", version: 1, role: "handles" },
      { kind: "command", name: "workflow.job.enqueue", version: 1, role: "handles" },
      { kind: "query", name: "workflow.job.status", version: 1, role: "handles" }
    ],
    create: (context) => {
      const jobControl = context[capability.JOB_CONTROL];
      assertJobControl(jobControl);
      const service = Object.freeze({
        cancel: (message) => jobControl.cancel(message),
        cleanup: (message) => jobControl.cleanup(message),
        enqueue: (message) => jobControl.enqueue(message),
        readStatus: (message) => jobControl.readStatus(message)
      });
      return {
        capabilities: { [capability.CONTROL_SERVICE]: service },
        contractHandlers: [
          { kind: "command", name: "workflow.job.cancel", version: 1, handler: service.cancel },
          { kind: "command", name: "workflow.job.cleanup", version: 1, handler: service.cleanup },
          { kind: "command", name: "workflow.job.enqueue", version: 1, handler: service.enqueue },
          { kind: "query", name: "workflow.job.status", version: 1, handler: service.readStatus }
        ]
      };
    }
  });
}

function assertJobControl(jobControl) {
  for (const method of ["cancel", "cleanup", "enqueue", "readStatus"]) {
    if (typeof jobControl?.[method] !== "function") {
      throw new Error(`Workflow job control method unavailable: ${method}`);
    }
  }
}

module.exports = {
  WORKFLOW_RUNTIME_MODULE_CAPABILITIES,
  createWorkflowRuntimeModule
};
