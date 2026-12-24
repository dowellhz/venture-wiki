"use strict";

const {
  createHistoricalModelBudgetCheckpoint,
  createModelCallBudgetService
} = require("../ai/public.js");
const { Result } = require("../shared/result.js");

const DESIGN_VERSION = "us-company-discovery-event-model-runtime-v1";
const MAX_CHECKPOINT_BYTES = 384 * 1024;
const DEFAULT_POLICY = Object.freeze({
  maxCalls: 1,
  maxTokens: 256 * 1024,
  maxDurationMs: 7 * 24 * 60 * 60 * 1000,
  outputTokenLimit: 4096
});

function createUsCompanyDiscoveryEventModelRuntimeService({
  store,
  createBudgetService = createModelCallBudgetService,
  policy = DEFAULT_POLICY,
  now = Date.now
} = {}) {
  if (typeof store?.commitDiscoveryEventModelExecution !== "function") {
    throw new TypeError("US discovery event model execution store is required");
  }

  async function prepare(event = {}) {
    const eventKey = String(event.eventKey || "").trim();
    const attemptId = String(event.processingAttemptId || "").trim();
    if (!eventKey || !attemptId || event.status !== "extracting") {
      return Result.fail("US discovery event execution identity required", {
        code: "US_DISCOVERY_EVENT_IDENTITY_REQUIRED",
        retryable: false
      });
    }
    const taskId = `us-company-discovery:${eventKey}`;
    let currentEvent = structuredClone(event);
    let execution = restoreExecution(event.modelExecution, taskId);
    if (event.modelExecution && !execution) {
      return Result.fail("US discovery event model ledger is incompatible", {
        code: "US_DISCOVERY_EVENT_MODEL_MIGRATION_REQUIRED",
        retryable: false
      });
    }
    if (!execution) {
      const initialized = createHistoricalModelBudgetCheckpoint({
        taskId,
        policy,
        nowMs: now(),
        historicalDates: [event.firstSeenAt, event.processingStartedAt],
        actor: "us-company-discovery-event-budget-migration",
        history: { eventKey, attemptCount: Number(event.attemptCount || 0), usageUnknown: true }
      });
      if (!initialized.ok) return initialized;
      execution = {
        version: 1,
        designVersion: DESIGN_VERSION,
        taskId,
        revision: 0,
        modelBudget: initialized.checkpoint,
        checkpointData: {},
        createdAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString()
      };
      const created = await persist(execution);
      if (!created.ok) return created;
    }

    let pending = Promise.resolve();
    let terminalFailure = null;
    async function persistQueued(update) {
      const operation = pending.then(async () => {
        if (terminalFailure) return terminalFailure;
        const next = { ...execution, ...update, updatedAt: new Date(now()).toISOString() };
        if (Buffer.byteLength(JSON.stringify(next), "utf8") > MAX_CHECKPOINT_BYTES) {
          terminalFailure = Result.fail("US discovery model checkpoint exceeds 384 KiB", {
            code: "US_DISCOVERY_EVENT_CHECKPOINT_TOO_LARGE",
            retryable: false
          });
          return terminalFailure;
        }
        const saved = await persist(next);
        if (!saved.ok) terminalFailure = saved;
        return saved;
      });
      pending = operation.then(() => undefined, () => undefined);
      return operation;
    }

    let budget;
    try {
      budget = createBudgetService({
        taskId,
        attemptId,
        policy: execution.modelBudget.limits,
        checkpoint: execution.modelBudget,
        now,
        saveCheckpoint: modelBudget => persistQueued({ modelBudget })
      });
    } catch (error) {
      return Result.fail(error, { code: "US_DISCOVERY_EVENT_MODEL_MIGRATION_REQUIRED", retryable: false });
    }
    const context = {
      radarBusinessTaskId: taskId,
      modelCallBudget: budget,
      modelCallOutputTokenLimit: Number(execution.modelBudget.requestOutputTokenLimit || policy.outputTokenLimit),
      checkpointData: structuredClone(execution.checkpointData || {}),
      checkpoint: async (patch = {}) => {
        const checkpointData = { ...(execution.checkpointData || {}), ...structuredClone(patch) };
        const saved = await persistQueued({ checkpointData });
        if (saved.ok) context.checkpointData = checkpointData;
        return saved;
      }
    };
    return Result.ok({ context, currentEvent: () => structuredClone(currentEvent) });

    async function persist(next) {
      const saved = await store.commitDiscoveryEventModelExecution(eventKey, attemptId, next, {
        expectedRevision: Number(execution?.revision || 0)
      });
      if (!saved?.ok) return saved || Result.fail("US discovery model checkpoint was not confirmed");
      execution = structuredClone(saved.execution);
      currentEvent = structuredClone(saved.event);
      return Result.ok({ revision: saved.revision });
    }
  }

  return { prepare };
}

function restoreExecution(value, taskId) {
  if (!value) return null;
  if (value.version !== 1 || value.designVersion !== DESIGN_VERSION || value.taskId !== taskId
    || !value.modelBudget || !value.checkpointData || !Number.isInteger(Number(value.revision))) return null;
  return structuredClone(value);
}

module.exports = {
  DEFAULT_POLICY,
  DESIGN_VERSION,
  createUsCompanyDiscoveryEventModelRuntimeService
};
