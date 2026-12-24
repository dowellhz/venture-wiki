"use strict";

const { materialIndexSourceVersion } = require("./material-index-source-version.js");
const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { withRetry } = require("../../shared/retry.js");
const {
  VECTOR_INDEX_JOB_TYPE,
  enqueueMaterialVectorIndexJob
} = require("../../workflow-runtime/public.js");

function prepareMaterialVectorIndexJob({ source = {}, companyName = "", archivePath = "", now = () => new Date().toISOString() } = {}) {
  const sourceId = String(source.id || "").trim();
  const resolvedArchivePath = String(archivePath || source.archivePath || "").trim();
  if (!sourceId || !resolvedArchivePath) return null;
  const jobId = buildMaterialVectorIndexJobId(sourceId);
  const queuedAt = now();
  source.vectorIndex = {
    ok: false,
    status: "queued",
    queued: true,
    jobId,
    sourceId,
    companyName: String(companyName || source.companyName || source.title || "").trim(),
    archivePath: resolvedArchivePath,
    queuedAt
  };
  return {
    jobId,
    type: VECTOR_INDEX_JOB_TYPE,
    payload: {
      sourceId,
      companyName: String(companyName || source.companyName || source.title || "").trim(),
      archivePath: resolvedArchivePath,
      source: buildSourceSnapshot(source)
    }
  };
}

async function runMaterialVectorIndexJob({
  job = {},
  context = {},
  materialVectorIndexer,
  readSourceById = null,
  writeSourceVectorIndexState = null,
  appendAuditEvent = async () => {},
  retrySleep = null,
  now = () => new Date().toISOString()
} = {}) {
  context.signal?.throwIfAborted();
  const audit = createAuditRecorder(appendAuditEvent);
  let stateWriteUnconfirmed = false;
  async function persistIndexState() {
    context.signal?.throwIfAborted();
    if (typeof writeSourceVectorIndexState !== "function" && !context.executionLease) return;
    // An exception or negative receipt may follow a committed write. Do not compensate it with a failure write.
    stateWriteUnconfirmed = true;
    const saved = await writeSourceVectorIndexState?.(sourceId, source.vectorIndex, context.executionLease);
    if (!saved?.ok) {
      const error = new Error(saved?.error || "索引状态写入未确认");
      error.code = saved?.code || "INDEX_STATE_WRITE_UNCONFIRMED";
      throw error;
    }
    stateWriteUnconfirmed = false;
  }
  const payload = job.payload || {};
  const sourceId = String(payload.sourceId || "").trim();
  const archivePath = String(payload.archivePath || "").trim();
  if (!sourceId) throw new Error("vector index sourceId required");
  if (!archivePath) throw new Error("vector index archivePath required");
  if (!materialVectorIndexer?.indexArchivedMaterial) throw new Error("material vector indexer does not support archived indexing");
  const storedSource = typeof readSourceById === "function" ? await readSourceById(sourceId) : null;
  const source = { ...(storedSource || payload.source || { id: sourceId, title: payload.companyName || sourceId }) };
  const companyName = String(payload.companyName || source.companyName || source.title || "").trim();
  const sourceVersion = materialIndexSourceVersion(source);
  source.archivePath = source.archivePath || archivePath;
  source.vectorIndex = {
    ...(source.vectorIndex || {}),
    ok: false,
    status: "running",
    jobId: job.id || payload.jobId || buildMaterialVectorIndexJobId(sourceId),
    sourceId,
    companyName,
    archivePath,
    sourceVersion,
    startedAt: now()
  };
  await persistIndexState();
  try {
    const runIndex = withRetry(async () => {
      const result = await materialVectorIndexer.indexArchivedMaterial({
        source,
        companyName,
        archivePath,
        sourceVersion,
        context
      });
      if (result?.retryable) {
        const error = new Error(result.reason || "vector reconciliation conflict");
        error.code = "VECTOR_RECONCILIATION_CONFLICT";
        throw error;
      }
      return result;
    }, {
      maxAttempts: 3,
      baseDelayMs: 50,
      maxDelayMs: 200,
      shouldRetry: (error) => error?.code === "VECTOR_RECONCILIATION_CONFLICT",
      ...(typeof retrySleep === "function" ? { sleep: retrySleep } : {}),
      onRetry: ({ attempt, nextAttempt }) => audit.record("postgres.vector_index.conflict_retry", {
        actor: "资料向量索引",
        sourceId,
        companyName,
        jobId: job.id || "",
        attempt,
        nextAttempt
      }).catch(() => {})
    });
    const result = await runIndex();
    const indexedDocuments = Number(result?.documents || 0);
    const indexedChunks = Number(result?.chunks || 0);
    source.vectorIndex = {
      ...result,
      documents: Number(result?.totalDocuments ?? indexedDocuments),
      chunks: Number(result?.totalChunks ?? indexedChunks),
      indexedDocuments,
      indexedChunks,
      status: result?.ok ? "succeeded" : (result?.skipped ? "skipped" : "failed"),
      jobId: job.id || payload.jobId || buildMaterialVectorIndexJobId(sourceId),
      sourceId,
      companyName,
      archivePath,
      sourceVersion,
      completedAt: now()
    };
    await persistIndexState();
    return { ok: Boolean(result?.ok), sourceId, companyName, archivePath, vectorIndex: source.vectorIndex };
  } catch (error) {
    source.vectorIndex = {
      ok: false,
      status: "failed",
      jobId: job.id || payload.jobId || buildMaterialVectorIndexJobId(sourceId),
      sourceId,
      companyName,
      archivePath,
      error: error.message || String(error),
      sourceVersion,
      completedAt: now()
    };
    if (!stateWriteUnconfirmed && error.code !== "JOB_EXECUTION_LEASE_LOST") await persistIndexState().catch(() => {});
    await audit.record("postgres.vector_index.job_failed", {
      actor: "资料向量索引",
      sourceId,
      companyName,
      archivePath,
      jobId: job.id || "",
      reason: error.message || String(error)
    }).catch(() => {});
    throw error;
  }
}

async function recordMaterialVectorIndexPreparationFailure({
  job = {},
  context = {},
  error,
  readSourceById,
  writeSourceVectorIndexState,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const payload = job.payload || {};
  const sourceId = String(payload.sourceId || "").trim();
  if (!sourceId || !context.executionLease || typeof readSourceById !== "function"
    || typeof writeSourceVectorIndexState !== "function") {
    return Result.fail("索引准备失败状态缺少持久化依赖", { code: "INDEX_STATE_IDENTITY_REQUIRED" });
  }
  const source = await readSourceById(sourceId);
  if (!source) return Result.fail("索引来源不存在", { code: "INDEX_STATE_TARGET_CHANGED" });
  if (source.vectorIndex?.status === "succeeded") return Result.ok({ sourceId, skipped: true });
  const vectorIndex = {
    ok: false,
    status: "failed",
    jobId: job.id,
    sourceId,
    companyName: String(payload.companyName || source.companyName || source.title || "").trim(),
    archivePath: String(payload.archivePath || source.archivePath || "").trim(),
    sourceVersion: materialIndexSourceVersion(source),
    error: error?.message || String(error || "索引准备失败"),
    completedAt: now()
  };
  const saved = await writeSourceVectorIndexState(sourceId, vectorIndex, context.executionLease);
  if (saved?.ok !== true) return saved || Result.fail("索引失败状态写入未确认", { code: "INDEX_STATE_WRITE_UNCONFIRMED" });
  const audit = createAuditRecorder(appendAuditEvent);
  await audit.record("postgres.vector_index.preparation_failed", {
    actor: "资料向量索引",
    sourceId,
    jobId: job.id,
    code: error?.code || "INDEX_MODEL_BUDGET_UNAVAILABLE",
    reason: vectorIndex.error
  }).catch(() => {});
  return Result.ok({ sourceId, vectorIndex });
}

function buildMaterialVectorIndexJobId(sourceId = "") {
  const normalized = String(sourceId || "").trim().replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 120);
  return `job_material_vector_index_${normalized || "source"}`;
}

function buildSourceSnapshot(source = {}) {
  return {
    id: source.id || "",
    title: source.title || "",
    type: source.type || source.sourceType || "",
    sourceType: source.sourceType || source.type || "",
    path: source.path || "",
    originalPath: source.originalPath || "",
    archivePath: source.archivePath || "",
    archiveRevision: source.archiveRevision || "",
    archiveContentHash: source.archiveContentHash || "",
    sourcePriority: source.sourcePriority || "",
    createdAt: source.createdAt || ""
  };
}

module.exports = {
  VECTOR_INDEX_JOB_TYPE,
  buildMaterialVectorIndexJobId,
  enqueueMaterialVectorIndexJob,
  prepareMaterialVectorIndexJob,
  recordMaterialVectorIndexPreparationFailure,
  runMaterialVectorIndexJob
};
