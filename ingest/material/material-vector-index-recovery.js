"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { VECTOR_INDEX_JOB_TYPE } = require("./material-vector-index-job.js");

const RECOVERY_CHECKPOINT_KEY = "materialVectorIndexRecovery";
const IDENTITY_REQUIRED_CODE = "INDEX_MODEL_BUDGET_IDENTITY_REQUIRED";
const PERSISTENCE_UNCONFIRMED_CODE = "INDEX_MODEL_BUDGET_PERSISTENCE_UNCONFIRMED";
const LEGACY_IDENTITY_ERROR = "索引归属未明确，不能创建独立预算";
const LEGACY_PERSISTENCE_ERROR = "Index model budget persistence unconfirmed";

function planMaterialVectorIndexRecovery({ job = {}, error, now = () => new Date().toISOString(), maxRetries = 3 } = {}) {
  const retryAttempt = Math.max(0, Number(job.payload?._queueFailedRetryAttempt) || 0);
  const retryLimit = normalizeRetryLimit(maxRetries);
  const exhausted = retryAttempt >= retryLimit;
  const updatedAt = now();
  return {
    version: 1,
    status: exhausted ? "exhausted" : "waiting",
    code: String(error?.code || IDENTITY_REQUIRED_CODE),
    ...(error?.causeCode ? { causeCode: String(error.causeCode) } : {}),
    reason: String(error?.message || LEGACY_IDENTITY_ERROR),
    sourceId: String(job.payload?.sourceId || ""),
    retryAttempt,
    maxRetries: retryLimit,
    nextRetryAt: exhausted ? "" : new Date(Date.parse(updatedAt) + retryDelayMs(retryAttempt)).toISOString(),
    updatedAt
  };
}

function createMaterialVectorIndexRecoveryService({
  readFailedJobs,
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  batchSize = 10,
  maxRetries = 3
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function reconcile() {
    if (typeof readFailedJobs !== "function") return Result.fail("向量索引失败任务读取服务不可用");
    if (typeof enqueuePersistedJob !== "function") return Result.fail("向量索引恢复队列不可用");
    try {
      const limit = Math.max(1, Math.min(100, Number(batchSize) || 10));
      const jobs = await readFailedJobs(limit * 5);
      const currentMs = resolveTimestamp(now());
      const stats = { candidates: 0, queued: 0, deferred: 0, exhausted: 0, failed: 0 };
      for (const job of Array.isArray(jobs) ? jobs : []) {
        if (stats.queued >= limit || !isRecoverableMaterialVectorIndexJob(job)) continue;
        stats.candidates += 1;
        const recovery = job.checkpoint?.[RECOVERY_CHECKPOINT_KEY] || {};
        if (recovery.status === "exhausted") {
          stats.exhausted += 1;
          continue;
        }
        const nextRetryAtMs = resolveTimestamp(recovery.nextRetryAt, 0);
        if (nextRetryAtMs > currentMs) {
          stats.deferred += 1;
          continue;
        }
        const result = await enqueuePersistedJob(job.id, {
          type: VECTOR_INDEX_JOB_TYPE,
          payload: job.payload,
          checkpoint: job.checkpoint,
          retryFailed: true,
          maxFailedRetries: normalizeRetryLimit(maxRetries)
        });
        if (result?.retryExhausted) stats.exhausted += 1;
        else if (result?.ok === false) stats.failed += 1;
        else if (!result?.duplicate || result?.status === "queued") stats.queued += 1;
      }
      if (stats.candidates || stats.failed) {
        await audit.record("postgres.vector_index.owner_retry_reconciled", stats).catch(() => {});
      }
      return Result.ok(stats);
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { reconcile };
}

function createMaterialVectorIndexRecoveryScheduler({
  recoveryService,
  intervalMs = 15 * 1000,
  now = () => new Date().toISOString(),
  log = () => {},
  reportError = () => {}
} = {}) {
  let inFlight = null;
  let nextRunAtMs = 0;

  async function runIfDue() {
    if (typeof recoveryService?.reconcile !== "function") return null;
    if (inFlight) return inFlight;
    const currentMs = resolveTimestamp(now());
    if (currentMs < nextRunAtMs) return null;
    nextRunAtMs = currentMs + Math.max(1000, Number(intervalMs) || 15 * 1000);
    inFlight = Promise.resolve(recoveryService.reconcile())
      .then((result) => {
        if (result?.ok === false) reportError(new Error(result.error || "向量索引恢复巡检失败"));
        else if (result?.queued) log(`material vector index retries queued: ${result.queued}`);
        return result;
      })
      .catch((error) => {
        reportError(error);
        return null;
      })
      .finally(() => { inFlight = null; });
    return inFlight;
  }

  return { runIfDue };
}

function isRecoverableMaterialVectorIndexJob(job = {}) {
  if (job.type !== VECTOR_INDEX_JOB_TYPE || job.status !== "failed" || !job.id || !job.payload?.sourceId) return false;
  const recovery = job.checkpoint?.[RECOVERY_CHECKPOINT_KEY];
  if ([IDENTITY_REQUIRED_CODE, PERSISTENCE_UNCONFIRMED_CODE].includes(recovery?.code)) return true;
  const error = String(job.error || "");
  return error.includes(LEGACY_IDENTITY_ERROR) || error.includes(LEGACY_PERSISTENCE_ERROR);
}

function retryDelayMs(retryAttempt) {
  return [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000][Math.min(2, Math.max(0, Number(retryAttempt) || 0))];
}

function normalizeRetryLimit(value) {
  return Math.max(1, Math.min(5, Math.floor(Number(value) || 3)));
}

function resolveTimestamp(value, fallback = Date.now()) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : fallback;
}

module.exports = {
  IDENTITY_REQUIRED_CODE,
  LEGACY_IDENTITY_ERROR,
  LEGACY_PERSISTENCE_ERROR,
  PERSISTENCE_UNCONFIRMED_CODE,
  RECOVERY_CHECKPOINT_KEY,
  createMaterialVectorIndexRecoveryScheduler,
  createMaterialVectorIndexRecoveryService,
  isRecoverableMaterialVectorIndexJob,
  planMaterialVectorIndexRecovery,
  retryDelayMs
};
