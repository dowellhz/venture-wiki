"use strict";
const { createHash } = require("node:crypto");
const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
const { createPipelineStageCheckpointService } = require("../../shared/pipeline-stage-checkpoint-service.js");
const { createTaskArtifactCheckpoint } = require("../../shared/task-artifact-checkpoint.js");

function createPdfOcrPageCheckpoint({ buffer, revision, targetPages = [], context = {} }) {
  const taskId = context.radarBusinessTaskId || context.jobId;
  if (!taskId || typeof context.checkpoint !== "function") return null;
  const inputRevision = createDerivedArtifactDescriptor({ artifactType: "pdf-ocr-pages", transformKey: "recognize",
    sourceRevision: createHash("sha256").update(buffer).digest("hex"), dependencies: { revision } }).revision;
  const pipeline = createPipelineStageCheckpointService({ context, taskId, namespace: `pdfOcr_${inputRevision}`,
    inputRevision, modelRevision: revision, designVersion: "pdf-ocr-pages-v1", promptVersion: "none",
    stages: targetPages.map(page => `page_${page}`), requireConfirmation: true });
  return page => createTaskArtifactCheckpoint({ taskId, requestKey: `${inputRevision}:page:${page}`,
    store: context.modelArtifactStore, signal: context.signal,
    checkpoint: { restore: () => pipeline.restore(`page_${page}`)?.result,
      save: result => pipeline.save(`page_${page}`, { result }) },
    validate: result => {
      if (result?.page !== page || typeof result.text !== "string") throw new Error("PDF OCR 页面回执不匹配");
    } });
}
module.exports = { createPdfOcrPageCheckpoint };
