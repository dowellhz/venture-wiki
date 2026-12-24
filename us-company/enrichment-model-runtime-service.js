"use strict";

const {
  createHistoricalModelBudgetCheckpoint,
  createModelCallBudgetService
} = require("../ai/public.js");
const { Result } = require("../shared/result.js");
const { candidateRevision } = require("./candidate-aggregate.js");
const { applyCandidateEnrichmentCheckpoint } = require("./candidate-enrichment-lifecycle.js");

const RUNTIME_VERSION = 1;
const RUNTIME_DESIGN_VERSION = "us-company-enrichment-model-runtime-v1";
const MAX_RUNTIME_BYTES = 768 * 1024;
const DEFAULT_POLICY = Object.freeze({
  maxCalls: 8,
  maxTokens: 1024 * 1024,
  maxDurationMs: 14 * 24 * 60 * 60 * 1000,
  outputTokenLimit: 8192
});

function createUsCompanyEnrichmentModelRuntimeService({
  repository,
  createBudgetService = createModelCallBudgetService,
  policy = DEFAULT_POLICY,
  now = Date.now
} = {}) {
  if (!repository?.findById || !repository?.save) {
    throw new TypeError("US enrichment candidate repository is required");
  }

  async function prepare(candidate = {}) {
    const candidateId = String(candidate.id || "").trim();
    const attemptId = String(candidate.enrichmentRunId || "").trim();
    if (!candidateId || !attemptId) {
      return Result.fail("US enrichment stable candidate and execution identity required", {
        code: "US_ENRICHMENT_IDENTITY_REQUIRED",
        retryable: false
      });
    }
    let current = await repository.findById(candidateId);
    if (current?.ok === false) return current;
    if (!current) {
      const seeded = await repository.save(candidate, { expectedRevision: 0, allowCreate: true });
      if (!seeded?.ok) return seeded || Result.fail("US enrichment candidate seed was not confirmed");
      current = seeded.candidate || candidate;
    }
    if (String(current.enrichmentRunId || "") !== attemptId || current.enrichmentStatus !== "running") {
      return Result.fail("US enrichment execution no longer owns the candidate", {
        code: "US_ENRICHMENT_OWNER_CONFLICT",
        retryable: false
      });
    }

    const taskId = `us-company-enrichment:${candidateId}`;
    let runtime = restoreRuntime(current.enrichmentModelExecution, taskId);
    if (current.enrichmentModelExecution && !runtime) {
      return Result.fail("US enrichment model runtime is incompatible; explicit migration required", {
        code: "US_ENRICHMENT_MODEL_BUDGET_MIGRATION_REQUIRED",
        retryable: false
      });
    }
    if (!runtime) {
      const initialized = createHistoricalModelBudgetCheckpoint({
        taskId,
        policy,
        nowMs: now(),
        historicalDates: [current.firstSeenAt, current.discoveredAt, current.createdAt],
        actor: "us-company-enrichment-budget-migration",
        history: {
          candidateId,
          enrichmentAttempts: Number(current.enrichmentAttempts || 0),
          usageUnknown: true
        }
      });
      if (!initialized.ok) return initialized;
      runtime = {
        version: RUNTIME_VERSION,
        designVersion: RUNTIME_DESIGN_VERSION,
        taskId,
        modelBudget: initialized.checkpoint,
        checkpointData: {},
        createdAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString()
      };
      const saved = await persistCandidate({ ...current, enrichmentModelExecution: runtime }, current);
      if (!saved.ok) return saved;
      current = saved.candidate;
      runtime = current.enrichmentModelExecution;
    }

    let pending = Promise.resolve();
    let terminalFailure = null;
    async function persistRuntime(update) {
      const operation = pending.then(async () => {
        if (terminalFailure) return terminalFailure;
        if (String(current.enrichmentRunId || "") !== attemptId || current.enrichmentStatus !== "running") {
          terminalFailure = Result.fail("US enrichment execution lost candidate ownership", {
            code: "US_ENRICHMENT_OWNER_CONFLICT",
            retryable: false
          });
          return terminalFailure;
        }
        const nextRuntime = {
          ...current.enrichmentModelExecution,
          ...update,
          lastAttemptId: attemptId,
          updatedAt: new Date(now()).toISOString()
        };
        if (Buffer.byteLength(JSON.stringify(nextRuntime), "utf8") > MAX_RUNTIME_BYTES) {
          terminalFailure = Result.fail("US enrichment checkpoint exceeds the 768 KiB limit", {
            code: "US_ENRICHMENT_CHECKPOINT_TOO_LARGE",
            retryable: false
          });
          return terminalFailure;
        }
        const saved = await persistCandidate({ ...current, enrichmentModelExecution: nextRuntime }, current);
        if (!saved.ok) {
          terminalFailure = saved;
          return saved;
        }
        current = saved.candidate;
        return Result.ok({ revision: candidateRevision(current) });
      });
      pending = operation.then(() => undefined, () => undefined);
      return operation;
    }

    let budget;
    try {
      budget = createBudgetService({
        taskId,
        attemptId,
        policy: runtime.modelBudget.limits,
        checkpoint: runtime.modelBudget,
        now,
        saveCheckpoint: async (modelBudget) => persistRuntime({ modelBudget })
      });
    } catch (error) {
      return Result.fail(error, {
        code: "US_ENRICHMENT_MODEL_BUDGET_MIGRATION_REQUIRED",
        retryable: false
      });
    }

    const context = {
      radarBusinessTaskId: taskId,
      modelCallBudget: budget,
      modelCallOutputTokenLimit: Number(runtime.modelBudget.requestOutputTokenLimit || policy.outputTokenLimit),
      checkpointData: structuredClone(runtime.checkpointData || {}),
      checkpoint: async (patch = {}) => {
        const checkpointData = { ...(current.enrichmentModelExecution?.checkpointData || {}), ...structuredClone(patch) };
        const saved = await persistRuntime({ checkpointData });
        if (saved.ok) context.checkpointData = checkpointData;
        return saved;
      }
    };

    async function saveEnrichmentCheckpoint(checkpoint) {
      const next = applyCandidateEnrichmentCheckpoint(current, checkpoint);
      const saved = await persistCandidate({
        ...next,
        enrichmentModelExecution: current.enrichmentModelExecution
      }, current);
      if (saved.ok) current = saved.candidate;
      return saved;
    }

    async function commit(candidateResult = {}) {
      await pending;
      if (terminalFailure) return terminalFailure;
      const next = {
        ...current,
        ...candidateResult,
        id: current.id,
        enrichmentModelExecution: current.enrichmentModelExecution,
        workflowRevision: candidateRevision(current)
      };
      const saved = await persistCandidate(next, current);
      if (saved.ok) current = saved.candidate;
      return saved;
    }

    return Result.ok({
      context,
      commit,
      currentCandidate: () => structuredClone(current),
      saveEnrichmentCheckpoint
    });
  }

  async function persistCandidate(next, previous) {
    const expectedRevision = candidateRevision(previous);
    const saved = await repository.save({ ...next, workflowRevision: expectedRevision + 1 }, { expectedRevision });
    if (!saved?.ok) return saved || Result.fail("US enrichment candidate checkpoint was not confirmed");
    return Result.ok({ candidate: saved.candidate || next });
  }

  return { prepare };
}

function restoreRuntime(value, taskId) {
  if (!value) return null;
  if (value.version !== RUNTIME_VERSION || value.designVersion !== RUNTIME_DESIGN_VERSION
    || value.taskId !== taskId || !value.modelBudget || !value.checkpointData) {
    return null;
  }
  return structuredClone(value);
}

module.exports = {
  DEFAULT_POLICY,
  RUNTIME_DESIGN_VERSION,
  createUsCompanyEnrichmentModelRuntimeService
};
