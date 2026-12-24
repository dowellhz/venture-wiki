"use strict";

const { createModelCallBudgetService } = require("../../ai/model-execution-public.js");
const { buildPipelineInputRevision } = require("../../shared/pipeline-stage-checkpoint-service.js");
const { createDurablePipelineService } = require("../../shared/durable-pipeline-service.js");
const { buildPairKey } = require("./person-duplicate-judge-worker-service.js");
const { summarizePersonForAi } = require("./person-duplicate-ai-judge-service.js");

const NAMESPACE = "personDuplicateJudge";
const STEP_VERSION = "person-duplicate-judge-v2";
const MAX_MODEL_CALLS = 2;
const MAX_MODEL_TOKENS = 128 * 1024;
const MAX_DURATION_MS = 5 * 60 * 1000;
const RETENTION_MS = 370 * 24 * 60 * 60 * 1000;

function createPersonDuplicateJudgePipelineService({
  checkpointStore,
  judgeService,
  getModelConfig = () => ({}),
  createBudgetService = createModelCallBudgetService,
  createPipeline = createDurablePipelineService,
  now = () => Date.now(),
  createLeaseId
} = {}) {
  if (!judgeService?.judgeDuplicatePair) throw new TypeError("judgeService.judgeDuplicatePair is required");

  async function judgeDuplicatePair(pair = {}, context = {}) {
    const pairKey = buildPairKey(pair.left?.id, pair.right?.id);
    if (!pairKey) throw new TypeError("Stable person duplicate pair identity required");
    const config = getModelConfig();
    const reviewEpoch = new Date(now()).getUTCFullYear();
    const inputRevision = buildPipelineInputRevision({
      reviewEpoch,
      left: summarizePersonForAi(pair.left),
      right: summarizePersonForAi(pair.right)
    });
    const modelRevision = buildPipelineInputRevision({
      provider: config.provider || config.providerId || "",
      model: config.model || "",
      baseUrl: config.baseUrl || "",
      requiresApiKey: config.requiresApiKey !== false,
      credentialConfigured: config.requiresApiKey === false || Boolean(config.apiKey)
    });
    const operationBudget = {
      maxCalls: MAX_MODEL_CALLS,
      priorCalls: context.historicalUsageUnknown ? 1 : 0
    };
    const pipeline = createPipeline({
      store: checkpointStore,
      namespace: NAMESPACE,
      ownerId: `${pairKey}:${reviewEpoch}`,
      inputRevision,
      modelRevision,
      maxAttempts: 2,
      maxDurationMs: MAX_DURATION_MS,
      retentionMs: RETENTION_MS,
      now,
      ...(createLeaseId ? { createLeaseId } : {}),
      steps: [{
        name: "judge",
        version: STEP_VERSION,
        usesModel: true,
        run: async ({ signal, progress, taskId, lease }) => {
          let partial = structuredClone(progress.restore() || {});
          let persistence = Promise.resolve();
          const updatePartial = (change) => {
            const operation = persistence.then(async () => {
              partial = change(structuredClone(partial));
              await progress.save(partial);
              return { ok: true };
            });
            persistence = operation.then(() => undefined, () => undefined);
            return operation;
          };
          const budget = createBudgetService({
            taskId,
            attemptId: lease.leaseId,
            policy: { maxCalls: MAX_MODEL_CALLS, maxTokens: MAX_MODEL_TOKENS, maxDurationMs: MAX_DURATION_MS },
            checkpoint: partial.modelBudget || null,
            now,
            saveCheckpoint: async (modelBudget) => {
              return updatePartial((current) => ({ ...current, modelBudget }));
            }
          });
          return judgeService.judgeDuplicatePair(pair, {
            signal,
            modelBusinessTaskId: taskId,
            modelCallBudget: budget,
            modelCallOutputTokenLimit: 1200,
            modelCallOperationBudgets: { person_duplicate_judge: operationBudget },
            checkpointData: partial.modelCheckpointData || {},
            checkpoint: async (patch) => updatePartial((current) => ({
              ...current,
              modelCheckpointData: { ...(current.modelCheckpointData || {}), ...patch }
            }))
          });
        }
      }]
    });
    const result = await pipeline.run({ signal: context.signal, actor: context.actor || "person-duplicate-judge-worker" });
    if (!result?.ok) {
      throw Object.assign(new Error(result?.error || "人物重复判定失败"), {
        code: result?.code || "PERSON_DUPLICATE_JUDGE_FAILED",
        retryable: result?.retryable !== false,
        taskId: result?.taskId || pipeline.taskId
      });
    }
    return result.artifacts.judge;
  }

  return { judgeDuplicatePair };
}

module.exports = {
  MAX_DURATION_MS,
  MAX_MODEL_CALLS,
  MAX_MODEL_TOKENS,
  NAMESPACE,
  RETENTION_MS,
  STEP_VERSION,
  createPersonDuplicateJudgePipelineService
};
