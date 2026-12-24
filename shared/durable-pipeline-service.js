"use strict";

const { randomUUID } = require("node:crypto");
const { Result } = require("./result.js");
const { buildPipelineInputRevision, createPipelineStageCheckpointService } = require("./pipeline-stage-checkpoint-service.js");

function createDurablePipelineService({
  store, namespace, ownerId, inputRevision, modelRevision, steps,
  maxAttempts = 2, maxDurationMs = 1800000, retentionMs = 30 * 86400000,
  designVersion = "durable-pipeline-v1", promptVersion = "stage-revisions-v1",
  now = () => Date.now(), createLeaseId = randomUUID,
  scheduleInterval = setInterval, cancelInterval = clearInterval,
  scheduleTimeout = setTimeout, cancelTimeout = clearTimeout
}) {
  const required = ["readPipelineCheckpoint", "claimPipelineCheckpoint", "writePipelineCheckpoint",
    "renewPipelineCheckpoint", "releasePipelineCheckpoint"];
  if (required.some((method) => typeof store?.[method] !== "function")) throw new TypeError("Durable pipeline store required");
  if (!namespace || !ownerId || !modelRevision || !steps?.length) throw new TypeError("Durable pipeline identity and steps required");
  if (![maxAttempts, maxDurationMs, retentionMs].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError("Durable pipeline budgets must be positive integers");
  }
  const stageRevisions = {};
  let previous = "";
  for (const step of steps) {
    previous = buildPipelineInputRevision({ previous, input: step.inputRevision || inputRevision,
      model: step.usesModel ? modelRevision : "", version: step.version || "1", name: step.name });
    stageRevisions[step.name] = previous;
  }
  const taskId = `${namespace}:${ownerId}:${previous.slice(0, 24)}`;

  async function run({ signal, actor = "pipeline", manualRetry = false } = {}) {
    signal?.throwIfAborted();
    const saved = await store.readPipelineCheckpoint(taskId);
    const predecessor = saved || (await store.readLatestPipelineCheckpoint?.({ namespace, ownerId }))?.data;
    const leaseId = createLeaseId();
    const controller = new AbortController();
    const executionSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const leaseDurationMs = 90000;
    let revision;
    const context = {
      checkpointData: predecessor ? { [namespace]: predecessor } : {},
      checkpoint: async (patch) => {
        const snapshot = patch[namespace];
        const result = await store.writePipelineCheckpoint(taskId, snapshot, {
          leaseId, expectedRevision: revision, leaseDurationMs, namespace, ownerType: namespace, ownerId,
          status: snapshot.nextStep === "" && snapshot.completedStages.length === steps.length ? "completed" : "running"
        });
        if (result?.ok) revision = result.revision;
        return result;
      }
    };
    let checkpoint = makeCheckpoint(context);
    if (checkpoint.current().completedStages.length === steps.length) return success(checkpoint, true);
    if (!manualRetry && Number(checkpoint.current().retryCount || 0) >= maxAttempts) {
      return Result.fail("Pipeline retry budget exhausted; retained artifacts are available", {
        taskId, code: "retry_budget_exhausted", retryable: false, checkpoint: checkpoint.current()
      });
    }
    const claim = await store.claimPipelineCheckpoint(taskId, checkpoint.current(), {
      leaseId, leaseDurationMs, namespace, ownerType: namespace, ownerId,
      expiresAt: new Date(now() + retentionMs).toISOString()
    });
    if (!claim?.ok) return Result.fail("Pipeline is already claimed", { taskId, code: "conflict", retryable: true });
    revision = claim.revision;
    // The row may have advanced between our read and claim.
    if (claim.checkpoint) {
      context.checkpointData = { [namespace]: claim.checkpoint };
      checkpoint = makeCheckpoint(context);
    }
    if (!manualRetry && Number(checkpoint.current().retryCount || 0) >= maxAttempts) {
      await store.releasePipelineCheckpoint(taskId, { leaseId, status: "failed" });
      return Result.fail("Pipeline retry budget exhausted; retained artifacts are available", {
        taskId, code: "retry_budget_exhausted", retryable: false, checkpoint: checkpoint.current()
      });
    }
    const startedAt = now();
    const previouslyElapsed = Number(checkpoint.current().elapsedMs || 0);
    const durationLimit = manualRetry ? previouslyElapsed + maxDurationMs : maxDurationMs;
    let finished = false;
    let renewing = false;
    const heartbeat = scheduleInterval(async () => {
      if (renewing || finished) return;
      renewing = true;
      try {
        const renewed = await store.renewPipelineCheckpoint(taskId, { leaseId, leaseDurationMs });
        if (!renewed?.ok && !finished) controller.abort(pipelineError("conflict", "Pipeline lease lost"));
      } catch (error) {
        if (!finished) controller.abort(pipelineError("conflict", error?.message || "Lease renewal failed"));
      } finally { renewing = false; }
    }, 20000);
    const deadline = scheduleTimeout(() => controller.abort(pipelineError("budget_exhausted", "Pipeline time budget exhausted")),
      Math.max(1, durationLimit - previouslyElapsed));
    const elapsedMs = () => previouslyElapsed + now() - startedAt;
    try {
      if (previouslyElapsed >= durationLimit) throw pipelineError("budget_exhausted", "Pipeline time budget exhausted");
      await checkpoint.save("pending", {}, { retryCount: Number(checkpoint.current().retryCount || 0) + 1,
        ...(manualRetry ? { manualRetryGrant: { actor, grantedAt: new Date(now()).toISOString(),
          attempt: Number(checkpoint.current().retryCount || 0) + 1, durationLimitMs: durationLimit } } : {}) });
      for (const step of steps) {
        executionSignal.throwIfAborted();
        if (checkpoint.restore(step.name)) continue;
        const artifact = checkpoint.current().effectResults?.[step.name] ?? await step.run({
          artifacts: checkpoint.current().artifactsByStage, signal: executionSignal, actor,
          lease: { taskId, leaseId }, taskId, checkpoint: checkpoint.current(),
          progress: {
            restore: () => checkpoint.current().partialByStage?.[step.name] || null,
            save: async (artifact) => {
              if (controller.signal.reason?.code === "conflict") throw controller.signal.reason;
              return checkpoint.save("pending", {}, { elapsedMs: elapsedMs(), partialStage: { name: step.name, artifact } });
            }
          }
        });
        // Preserve completed generation even when its budget just expired; never write after losing ownership.
        if (controller.signal.reason?.code === "conflict") throw controller.signal.reason;
        await checkpoint.save(step.name, artifact, { elapsedMs: elapsedMs() });
      }
      finished = true;
      await store.releasePipelineCheckpoint(taskId, { leaseId, status: "completed" });
      return success(checkpoint, Boolean(saved));
    } catch (error) {
      let checkpointError = "";
      if (error?.code !== "conflict" && checkpoint.current().nextStep !== "") {
        try {
          await checkpoint.saveFailure(error, { elapsedMs: elapsedMs() });
          await store.releasePipelineCheckpoint(taskId, { leaseId, status: "failed" });
        } catch (failure) { checkpointError = failure?.message || String(failure); }
      }
      return Result.fail(error, { taskId, code: error?.code || "pipeline_failed",
        retryable: error?.code !== "budget_exhausted" && Number(checkpoint.current().retryCount || 0) < maxAttempts,
        checkpoint: checkpoint.current(), checkpointError });
    } finally {
      finished = true;
      cancelInterval(heartbeat);
      cancelTimeout(deadline);
    }
  }

  function makeCheckpoint(context) {
    return createPipelineStageCheckpointService({ context, namespace, taskId, inputRevision,
      modelRevision, designVersion, promptVersion,
      stages: steps.map((step) => step.name), stageRevisions,
      budget: { maxAttempts, maxDurationMs, retentionMs }, now: () => new Date(now()).toISOString() });
  }
  function success(checkpoint, resumed) {
    return Result.ok({ taskId, checkpoint: checkpoint.current(), artifacts: checkpoint.current().artifactsByStage, resumed });
  }
  return { run, taskId };
}

function pipelineError(code, message) {
  return Object.assign(new Error(message), { code });
}

module.exports = { createDurablePipelineService };
