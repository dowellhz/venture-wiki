"use strict";

const { randomUUID } = require("node:crypto");
const { withRetry } = require("../shared/retry.js");

const { SOURCE_VECTOR_CLEANUP_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function buildSourceVectorCleanupJob({ sourceId = "", requestedAt = "", operationId = "" } = {}) {
  const id = String(sourceId || "").trim();
  if (!id) return null;
  const timestamp = String(requestedAt || new Date().toISOString());
  const suffix = sanitizeId(operationId || randomUUID());
  return {
    id: `job_source_vector_cleanup_${sanitizeId(id)}_${suffix}`,
    type: SOURCE_VECTOR_CLEANUP_JOB_TYPE,
    status: "queued",
    payload: { sourceId: id, requestedAt: timestamp },
    startedAt: timestamp,
    updatedAt: timestamp,
    progress: {
      stage: "queued",
      stageIndex: 0,
      status: "queued",
      message: "来源向量清理已进入后台队列。",
      updatedAt: timestamp
    }
  };
}

function buildSourceVectorCleanupJobs(sourceIds = [], options = {}) {
  return Array.from(new Set((sourceIds || []).map((sourceId) => String(sourceId || "").trim()).filter(Boolean)))
    .map((sourceId) => buildSourceVectorCleanupJob({ ...options, sourceId }));
}

async function runSourceVectorCleanupJob({ job = {}, vectorStore, retrySleep = null } = {}) {
  const sourceId = String(job.payload?.sourceId || "").trim();
  if (!sourceId) throw new Error("source vector cleanup sourceId required");
  if (typeof vectorStore?.deleteBySourceIdIfUnreferenced !== "function") {
    throw new Error("conditional source vector cleanup unavailable");
  }
  const cleanup = withRetry(async () => {
    const result = await vectorStore.deleteBySourceIdIfUnreferenced(sourceId);
    if (!result?.ok) throw new Error(result?.error || "source vector cleanup failed");
    return result;
  }, {
    maxAttempts: 3,
    baseDelayMs: 100,
    maxDelayMs: 500,
    ...(typeof retrySleep === "function" ? { sleep: retrySleep } : {})
  });
  const result = await cleanup();
  return { ok: true, sourceId, ...result };
}

function sanitizeId(value) {
  return String(value || "").replace(/[^0-9A-Za-z_-]+/g, "_").slice(0, 100) || "source";
}

module.exports = {
  SOURCE_VECTOR_CLEANUP_JOB_TYPE,
  buildSourceVectorCleanupJob,
  buildSourceVectorCleanupJobs,
  runSourceVectorCleanupJob
};
