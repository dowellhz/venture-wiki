"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createModelArtifactCheckpoint } = require("../ai/model-execution-public.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { throwRagCheckpointReadError } = require("./rag-model-result-checkpoint.js");

const fingerprint = value => createHash("sha256").update(stableSerialize(value)).digest("hex");

function createRagStageRunner({ context, material, embeddingProvider, rerankerService, vectorStore }) {
  const taskId = context.radarBusinessTaskId || context.jobId;
  async function observe(code, run) {
    const warnings = material.modelCheckpointWarnings ||= [];
    return observeModelCall({ modelCallWarnings: warnings }, code, run);
  }
  async function dependencies(database) {
    context.signal?.throwIfAborted();
    if (!embeddingProvider.resolveCheckpointIdentity) throw new Error("RAG embedding checkpoint identity unavailable");
    if (rerankerService?.rerank && !rerankerService.resolveCheckpointIdentity) throw new Error("RAG reranker checkpoint identity unavailable");
    let index = "not-used";
    if (database) {
      index = "disabled";
      if (vectorStore?.isEnabled?.() && vectorStore.search) {
        index = await vectorStore.readIndexRevision?.({ companyName: material.companyName || "",
          sourceIds: material.sourceIds || [], signal: context.signal });
        if (!index) throw new Error("RAG vector index revision unavailable");
      }
    }
    return { embedding: await embeddingProvider.resolveCheckpointIdentity(context),
      reranker: await rerankerService?.resolveCheckpointIdentity?.(context) || null, index };
  }
  return async function runStage({ key, input, database = false, run, validate }) {
    context.signal?.throwIfAborted();
    if (!taskId || typeof context.checkpoint !== "function") return run({});
    const before = await observe("RAG_CHECKPOINT_DEPENDENCY_UNAVAILABLE", () => dependencies(database));
    context.signal?.throwIfAborted();
    if (!before.ok) return run({});
    const checkpoint = createModelArtifactCheckpoint({ taskId, context, requireConfirmation: true,
      config: { provider: "rag", model: fingerprint(before.value) }, messages: [input],
      namespace: `ragStage_${fingerprint(key).slice(0, 20)}`, stage: "result", artifactKey: "result",
      designVersion: "rag-retrieval-v2-model-space", validate: result => {
        validate(result?.value);
        if (result.digest !== fingerprint(result.value)) throw new Error("RAG checkpoint content digest mismatch");
      }
    });
    const restored = await observe("RAG_CHECKPOINT_INVALID", () => checkpoint.restore());
    context.signal?.throwIfAborted();
    if (!restored.ok) throwRagCheckpointReadError(restored);
    if (restored.ok && restored.value) {
      const current = await observe("RAG_CHECKPOINT_DEPENDENCY_UNAVAILABLE", () => dependencies(database));
      context.signal?.throwIfAborted();
      if (current.ok && fingerprint(current.value) === fingerprint(before.value)) {
        recordModelCallWarnings({ modelCallWarnings: material.modelCheckpointWarnings ||= [] }, restored.value.warnings || []);
        return restored.value.value;
      }
    }
    const warningOffset = material.modelCheckpointWarnings?.length || 0;
    const state = {};
    const value = await run(state);
    context.signal?.throwIfAborted();
    await observe("RAG_CHECKPOINT_UNCONFIRMED", async () => {
      if (state.incomplete) throw new Error("RAG degraded result retained without reusable checkpoint");
      const after = await dependencies(database);
      if (fingerprint(after) !== fingerprint(before.value)) throw new Error("RAG dependencies changed during retrieval");
      await checkpoint.save({ value, digest: fingerprint(value), warnings: (material.modelCheckpointWarnings || []).slice(warningOffset) });
    });
    context.signal?.throwIfAborted();
    return value;
  };
}

function validateRagRows(rows) {
  if (!Array.isArray(rows) || rows.some(row => !row || typeof (row.text ?? row.content) !== "string")) {
    throw new Error("RAG checkpoint requires retrieved text rows");
  }
}
module.exports = { createRagStageRunner, validateRagRows };
