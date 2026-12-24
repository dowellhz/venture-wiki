"use strict";

const { randomUUID } = require("node:crypto");
const { Result } = require("../shared/result.js");
const {
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const { assertPipelineImplementation } = require("../workflow-runtime/pipeline-definition.js");

const DESIGN_VERSION = "monthly-financing-report-pipeline-v1";
const PROMPT_VERSION = "monthly-financing-trend-v1";
const DEFAULT_MAX_DURATION_MS = 45 * 60 * 1000;

function createMonthlyFinancingReportPipeline({
  checkpointStore,
  taskId,
  inputRevision,
  modelRevision = "configured",
  steps = [],
  definition = null,
  budget = {},
  signal = null,
  now = () => new Date().toISOString(),
  nowMs = () => Date.now(),
  createLeaseId = () => `monthly_financing_${randomUUID()}`
} = {}) {
  assertDependencies(checkpointStore, taskId, steps);
  if (definition) assertPipelineImplementation(definition, { stages: steps.map((step) => step.name) });
  const normalizedBudget = {
    maxDurationMs: positiveNumber(budget.maxDurationMs, definition?.budget?.maxDurationMs || DEFAULT_MAX_DURATION_MS),
    maxStageAttempts: Math.max(1, Math.floor(positiveNumber(
      budget.maxStageAttempts,
      definition?.budget?.maxStageAttempts || 2
    )))
  };

  async function run() {
    const restored = await checkpointStore.readPipelineCheckpoint(taskId);
    const leaseId = createLeaseId();
    const context = createCheckpointContext(restored, leaseId);
    const checkpoint = createPipelineStageCheckpointService({
      context,
      namespace: "monthlyFinancingReport",
      taskId,
      inputRevision,
      modelRevision,
      designVersion: definition?.designVersion || DESIGN_VERSION,
      promptVersion: PROMPT_VERSION,
      stages: steps.map((step) => step.name),
      budget: normalizedBudget,
      now
    });
    if (hasCompletedPipeline(checkpoint.current(), steps)) {
      const artifacts = await restoreCompletedArtifacts(checkpoint, steps);
      return Result.ok({ taskId, artifacts, checkpoint: checkpoint.current(), resumed: true, reused: true });
    }
    if (hasExhaustedAttempts(checkpoint.current(), normalizedBudget)) {
      return Result.fail("月度融资报告已达到自动重试预算，已保留当前最佳产物", {
        taskId,
        code: "retry_budget_exhausted",
        category: "budget",
        retryable: false,
        checkpoint: checkpoint.current()
      });
    }
    const claim = await checkpointStore.claimPipelineCheckpoint(taskId, checkpoint.current(), {
      leaseId,
      leaseDurationMs: normalizedBudget.maxDurationMs + 60_000,
      namespace: "monthlyFinancingReport",
      ownerType: "financing_report",
      ownerId: taskId
    });
    if (!claim) return Result.fail("月度融资报告任务已由另一个进程执行", { code: "conflict", retryable: true });
    const startedAt = nowMs();
    const artifacts = {};
    try {
      for (const step of steps) {
        assertNotAborted(signal);
        assertWithinBudget(startedAt, normalizedBudget.maxDurationMs, nowMs);
        const restoredArtifact = checkpoint.restore(step.name);
        if (restoredArtifact) {
          artifacts[step.name] = await restoreStepArtifact(step, restoredArtifact, artifacts);
          continue;
        }
        artifacts[step.name] = await runStep(step, artifacts, checkpoint.current());
        assertNotAborted(signal);
        assertWithinBudget(startedAt, normalizedBudget.maxDurationMs, nowMs);
        await checkpoint.save(step.name, compactStepArtifact(step, artifacts[step.name]));
      }
      await checkpointStore.releasePipelineCheckpoint(taskId, { leaseId, status: "completed" });
      return Result.ok({ taskId, artifacts, checkpoint: checkpoint.current(), resumed: Boolean(restored) });
    } catch (error) {
      let checkpointError = "";
      if (error?.code !== "conflict" && !hasCompletedPipeline(checkpoint.current(), steps)) {
        try {
          await checkpoint.saveFailure(error, { retryCount: Number(checkpoint.current().retryCount || 0) + 1 });
          await checkpointStore.releasePipelineCheckpoint(taskId, { leaseId, status: "failed" });
        } catch (failure) {
          checkpointError = failure?.message || String(failure);
        }
      }
      return Result.fail(error, {
        taskId,
        code: error?.code || "pipeline_failed",
        category: error?.category || "pipeline",
        retryable: error?.retryable !== false,
        checkpoint: checkpoint.current(),
        checkpointError,
        artifacts
      });
    }
  }

  function createCheckpointContext(restored, leaseId) {
    return {
      checkpointData: restored ? { monthlyFinancingReport: restored } : {},
      checkpoint: async (patch) => {
        const result = await checkpointStore.writePipelineCheckpoint(taskId, patch.monthlyFinancingReport, {
          leaseId,
          leaseDurationMs: normalizedBudget.maxDurationMs + 60_000,
          namespace: "monthlyFinancingReport",
          ownerType: "financing_report",
          ownerId: taskId,
          status: patch.monthlyFinancingReport?.stage === steps.at(-1)?.name ? "completed" : "running"
        });
        return result;
      }
    };
  }

  return { run };
}

function hasCompletedPipeline(checkpoint, steps) {
  const completed = new Set(checkpoint?.completedStages || []);
  return steps.every((step) => completed.has(step.name));
}

function hasExhaustedAttempts(checkpoint, budget) {
  return Boolean(checkpoint?.failureReason)
    && Number(checkpoint?.retryCount || 0) >= Number(budget.maxStageAttempts || 1);
}

async function restoreCompletedArtifacts(checkpoint, steps) {
  const artifacts = {};
  for (const step of steps) {
    artifacts[step.name] = await restoreStepArtifact(step, checkpoint.restore(step.name), artifacts);
  }
  return artifacts;
}

async function runStep(step, artifacts, checkpoint) {
  if (typeof step.run !== "function") throw new TypeError(`pipeline step ${step.name} runner required`);
  return step.run({ artifacts, checkpoint });
}

async function restoreStepArtifact(step, restored, artifacts) {
  return typeof step.restore === "function" ? step.restore(restored, { artifacts }) : restored;
}

function compactStepArtifact(step, artifact) {
  return typeof step.compact === "function" ? step.compact(artifact) : artifact;
}

function assertWithinBudget(startedAt, maxDurationMs, nowMs) {
  if (nowMs() - startedAt < maxDurationMs) return;
  const error = new Error("月度融资报告达到时间预算，已保留当前 checkpoint");
  error.code = "budget_exhausted";
  error.category = "budget";
  error.retryable = false;
  throw error;
}

function assertNotAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error(signal.reason?.message || signal.reason || "月度融资报告任务已取消");
  error.name = "AbortError";
  error.code = "cancelled";
  error.category = "cancelled";
  error.retryable = false;
  throw error;
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function assertDependencies(store, taskId, steps) {
  const methods = ["readPipelineCheckpoint", "writePipelineCheckpoint", "claimPipelineCheckpoint", "releasePipelineCheckpoint"];
  const missing = methods.filter((method) => typeof store?.[method] !== "function");
  if (missing.length) throw new TypeError(`monthly financing checkpoint store required: ${missing.join(",")}`);
  if (!String(taskId || "").trim()) throw new TypeError("monthly financing taskId required");
  if (!Array.isArray(steps) || !steps.length || steps.some((step) => !step?.name)) {
    throw new TypeError("monthly financing pipeline steps required");
  }
}

module.exports = {
  DEFAULT_MAX_DURATION_MS,
  DESIGN_VERSION,
  PROMPT_VERSION,
  createMonthlyFinancingReportPipeline
};
