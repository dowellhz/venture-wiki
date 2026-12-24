"use strict";
const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
const { createPipelineStageCheckpointService } = require("../../shared/pipeline-stage-checkpoint-service.js");
const { createTaskArtifactCheckpoint } = require("../../shared/task-artifact-checkpoint.js");

async function extractRegenerationSource({ documentExtractionService, payload, sourceId, context }) {
  const taskId = context.radarBusinessTaskId || context.jobId;
  if (!taskId || typeof context.checkpoint !== "function" || typeof documentExtractionService.describeInput !== "function") {
    return documentExtractionService.extractFile({ ...payload, signal: context.signal, extractionContext: context });
  }
  if (!sourceId) throw new Error("文件解析恢复缺少来源身份");
  context.signal?.throwIfAborted();
  const input = await documentExtractionService.describeInput({ ...payload, signal: context.signal });
  if (!input?.ok || !input.inputRevision) throw Object.assign(new Error(input?.error || "文件输入版本未确认"), { code: input?.code || "DOCUMENT_EXTRACTION_INPUT_UNAVAILABLE" });
  const descriptor = createDerivedArtifactDescriptor({ artifactType: "regeneration-source-extraction", transformKey: "extract-source", sourceRevision: input.inputRevision, dependencies: { sourceId } });
  const pipeline = createPipelineStageCheckpointService({ context, taskId, namespace: `sourceExtraction_${sourceId}`,
    inputRevision: descriptor.revision, modelRevision: "document-parser", designVersion: "source-extraction-v1", promptVersion: "none",
    stages: ["extracted"], requireConfirmation: true });
  let repairWarning;
  const checkpoint = createTaskArtifactCheckpoint({ taskId, requestKey: descriptor.revision, store: context.modelArtifactStore,
    signal: context.signal, repairManifest: async run => {
      try { await run(); } catch (error) { repairWarning = { code: "DOCUMENT_EXTRACTION_CHECKPOINT_UNCONFIRMED", error: error.message, retryable: true }; }
    }, checkpoint: { restore: () => pipeline.restore("extracted")?.result,
      save: result => pipeline.save("extracted", { result }) },
    validate: value => { if (value?.ok !== true || !String(value.markdown || value.text || "").trim()) throw new Error("文件解析回执缺少正文"); } });
  let restored;
  try { restored = await checkpoint.restore(); }
  catch (error) { throw Object.assign(new Error("文件解析结果恢复未确认", { cause: error }), { code: "DOCUMENT_EXTRACTION_RESTORE_UNCONFIRMED" }); }
  if (restored) return repairWarning ? { ...restored, checkpointWarning: repairWarning } : restored;
  const result = await documentExtractionService.extractFile({ ...payload, expectedInputRevision: input.inputRevision, signal: context.signal, extractionContext: context });
  if (result?.ok) {
    try { await checkpoint.save(result); }
    catch (error) {
      const warning = { code: "DOCUMENT_EXTRACTION_CHECKPOINT_UNCONFIRMED", error: error.message, retryable: true };
      return { ...result, checkpointWarning: warning };
    }
  }
  return result;
}
module.exports = { extractRegenerationSource };
