"use strict";
const { createTaskArtifactCheckpoint, validateTaskArtifactReference } = require("../shared/task-artifact-checkpoint.js");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { observeModelCall } = require("../shared/model-call-observation.js");
const { createModelResultCheckpoint } = require("./model-result-checkpoint.js");

function createModelArtifactCheckpoint(options) {
  const { context, validate, taskId } = options;
  const store = context.modelArtifactStore;
  const requestKey = createHash("sha256").update(stableSerialize({
    namespace: options.namespace, stage: options.stage, artifactKey: options.artifactKey,
    designVersion: options.designVersion, messages: options.messages, inputRevisionData: options.inputRevisionData,
    model: options.config.model, provider: options.config.provider || options.config.providerId, baseUrl: options.config.baseUrl
  })).digest("hex");
  const checkpoint = createModelResultCheckpoint({ ...options, validate: value => {
    if (value?.artifactStorage === "task-artifact-v1") validateTaskArtifactReference(value.reference, taskId); else validate(value);
  } });
  const artifact = createTaskArtifactCheckpoint({ taskId, requestKey, checkpoint, store, validate, signal: context.signal,
    repairManifest: run => observeModelCall(context, "MODEL_ARTIFACT_MANIFEST_UNCONFIRMED", run) });
  if (!artifact) return null;
  return { ...artifact, async saveLate(value, detail = {}) {
    validate(value);
    if (typeof context.lateModelArtifactStore?.write !== "function") throw new Error("Late model artifact store unavailable");
    const saved = await context.lateModelArtifactStore.write(value, {
      requestKey,
      artifactKind: "model-checkpoint-response",
      inputRevision: requestKey,
      budgetRequestRevision: detail.requestRevision,
      reservationId: String(detail.reservationId || ""),
      metadata: {
        namespace: options.namespace,
        stage: options.stage,
        model: String(options.config.model || ""),
        provider: String(options.config.provider || options.config.providerId || ""),
        usage: detail.payload?.usage || {}
      }
    });
    if (saved?.ok !== true) throw Object.assign(new Error(saved?.error || "Late model artifact retention unconfirmed"), {
      code: saved?.code || "MODEL_LATE_RESULT_RETENTION_UNCONFIRMED",
      retryable: saved?.retryable === true
    });
    return saved;
  } };
}
module.exports = { createModelArtifactCheckpoint };
