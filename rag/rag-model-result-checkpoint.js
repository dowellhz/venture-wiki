"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelArtifactCheckpoint } = require("../ai/model-execution-public.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");

const fingerprint = value => createHash("sha256").update(stableSerialize(value)).digest("hex");

async function runCheckpointedRagModelCall({ context, operation, model, input, validate, run }) {
  const taskId = context.radarBusinessTaskId || context.jobId;
  const revision = fingerprint({ operation, model, input });
  const checkpoint = taskId && typeof context.checkpoint === "function" ? createModelArtifactCheckpoint({
    taskId, context, requireConfirmation: true, config: { provider: operation, model },
    messages: [{ operation, input }], namespace: `ragModel_${revision}`,
    stage: "response", artifactKey: "result", designVersion: "rag-model-result-v1",
    validate: result => {
      validate?.(result?.value);
      if (!result || result.digest !== fingerprint(result.value) || !Array.isArray(result.warnings)) {
        throw new Error("RAG model checkpoint integrity mismatch");
      }
    }
  }) : null;
  if (checkpoint) {
    const restored = await observeModelCall(context, "RAG_MODEL_CHECKPOINT_INVALID", () => checkpoint.restore());
    context.signal?.throwIfAborted?.();
    if (!restored.ok) throwRagCheckpointReadError(restored);
    if (restored.ok && restored.value) {
      recordModelCallWarnings(context, restored.value.warnings);
      return restored.value.value;
    }
  }
  // Per-call warning collection avoids mixing concurrent embedding requests.
  const callContext = { ...context, modelCallWarnings: [] };
  let value;
  try {
    value = await run(callContext);
    validate?.(value);
    context.signal?.throwIfAborted?.();
    if (checkpoint) await observeModelCall(callContext, "RAG_MODEL_CHECKPOINT_UNCONFIRMED", () => checkpoint.save({
      value, digest: fingerprint(value), warnings: [...callContext.modelCallWarnings]
    }));
    context.signal?.throwIfAborted?.();
    return value;
  } finally {
    recordModelCallWarnings(context, callContext.modelCallWarnings);
  }
}

function throwRagCheckpointReadError(failure) {
  throw Object.assign(new Error(failure.error || "RAG checkpoint read unconfirmed"), {
    code: "RAG_CHECKPOINT_RECOVERY_UNCONFIRMED", retryable: true, modelBudgetBlocked: true
  });
}

function validateEmbeddingVectors(vectors, expectedCount) {
  const dimension = vectors?.[0]?.length;
  if (!Array.isArray(vectors) || vectors.length !== expectedCount
    || (expectedCount > 0 && (!Number.isSafeInteger(dimension) || dimension < 1))
    || vectors.some(vector => !Array.isArray(vector) || vector.length !== dimension || vector.some(value => !Number.isFinite(value)))) {
    throw new Error("Embedding response requires finite vectors with matching count and dimensions");
  }
}
function validateRerankerScores(scores, expectedCount) {
  if (!Array.isArray(scores) || scores.length !== expectedCount || scores.some(value => !Number.isFinite(Number(value)))) {
    throw new Error("reranker response count mismatch or non-finite score");
  }
}
module.exports = { runCheckpointedRagModelCall, validateEmbeddingVectors, validateRerankerScores, throwRagCheckpointReadError };
