"use strict";

const { buildOperationRunActions } = require("./operation-run-action-builder.js");
const {
  SOURCE,
  compactObject,
  event,
  numberOrUndefined,
  operationRun,
  text
} = require("./operation-run-adapters.js");

function adaptBatchIngestRuns(status = {}) {
  return (Array.isArray(status.batches) ? status.batches : []).map((batch) => {
    const metrics = normalizeBatchMetrics(batch.metrics);
    const state = batchState(metrics);
    const outcome = batchOutcome(metrics, state);
    const message = batchMessage(metrics, state);
    return operationRun({
      source: SOURCE.BATCH_INGEST,
      nativeId: text(batch.batchId || batch.id),
      kind: "batch_ingest",
      type: "company-batch-ingest",
      title: `批量入库 · ${text(batch.batchId || batch.id) || "未知批次"}`,
      state,
      outcome,
      blocking: false,
      message,
      startedAt: batch.createdAt,
      updatedAt: batch.updatedAt || batch.createdAt,
      finishedAt: state === "completed" ? batch.updatedAt : "",
      progress: {},
      events: [event({
        at: batch.updatedAt || batch.createdAt,
        stage: "batch-ingest",
        status: state,
        message
      })],
      actions: buildOperationRunActions({ sourceView: "ingest" }),
      metrics: compactObject({
        batchTotal: numberOrUndefined(metrics.total),
        batchPending: numberOrUndefined(metrics.pending),
        batchRunning: numberOrUndefined(metrics.running),
        batchSucceeded: numberOrUndefined(metrics.succeeded),
        batchFailed: numberOrUndefined(metrics.failed),
        batchDiscarded: numberOrUndefined(metrics.discarded)
      })
    });
  });
}

function batchState(metrics = {}) {
  if (metrics.running > 0) return "running";
  if (metrics.pending > 0) return "queued";
  return "completed";
}

function batchOutcome(metrics = {}, state = batchState(metrics)) {
  if (state !== "completed") return "";
  return metrics.failed > 0 || metrics.discarded > 0 ? "completed_with_errors" : "completed";
}

function batchMessage(metrics = {}, state = batchState(metrics)) {
  if (state === "running") {
    return `正在处理：成功 ${metrics.succeeded}/${metrics.total}，运行中 ${metrics.running}，等待 ${metrics.pending}`;
  }
  if (state === "queued") {
    return `等待处理：共 ${metrics.total} 项，队列中 ${metrics.pending} 项`;
  }
  if (metrics.failed > 0 || metrics.discarded > 0) {
    return `批次已结束：成功 ${metrics.succeeded} 项，失败 ${metrics.failed} 项，自动丢弃 ${metrics.discarded} 项`;
  }
  return `批次已完成：成功 ${metrics.succeeded}/${metrics.total} 项`;
}

function normalizeBatchMetrics(metrics = {}) {
  return {
    total: count(metrics.total),
    pending: count(metrics.pending),
    running: count(metrics.running),
    succeeded: count(metrics.succeeded),
    failed: count(metrics.failed),
    discarded: count(metrics.discarded)
  };
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

module.exports = {
  adaptBatchIngestRuns,
  batchMessage,
  batchOutcome,
  batchState
};
