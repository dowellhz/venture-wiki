"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { withRetry } = require("../shared/retry.js");

function createFinancingEmailDeliveryJobDefinition({ jobType, jobIdPrefix, auditType, auditActor, progressLabel } = {}) {
  if (!jobType || !jobIdPrefix || !auditType || !auditActor || !progressLabel) {
    throw new TypeError("financing email delivery job definition is incomplete");
  }

  function prepare({ entryId = "", entryRevision = 0, eventId = "", now = () => new Date().toISOString() } = {}) {
    const id = String(entryId || "").trim();
    const revision = Math.max(0, Number(entryRevision) || 0);
    if (!id) return null;
    return {
      jobId: `${jobIdPrefix}_${safeSegment(id)}_revision_${revision}`,
      type: jobType,
      payload: { entryId: id, entryRevision: revision, eventId: String(eventId || "").trim(), queuedAt: now() }
    };
  }

  async function enqueue(job = {}, { enqueuePersistedJob, appendAuditEvent = async () => {} } = {}) {
    if (!job?.jobId || job.type !== jobType) return Result.fail(`${jobType} job required`);
    if (typeof enqueuePersistedJob !== "function") return Result.fail("financing email delivery queue unavailable");
    const result = await enqueuePersistedJob(job.jobId, {
      type: job.type, payload: job.payload, retryFailed: true, maxFailedRetries: 3
    });
    await createAuditRecorder(appendAuditEvent).record(auditType, {
      actor: auditActor,
      entryId: job.payload.entryId,
      entryRevision: job.payload.entryRevision,
      eventId: job.payload.eventId,
      jobId: job.jobId,
      duplicate: Boolean(result?.duplicate)
    }).catch(() => {});
    return result;
  }

  function createEnqueueAdapter(deps = {}) {
    return async (message = {}) => {
      const job = prepare(message);
      if (!job) return Result.fail("entryId required");
      return enqueue(job, deps);
    };
  }

  async function run({ job = {}, deliver, context = {}, retryPolicy = {} } = {}) {
    if (job.type !== jobType) return Result.fail(`unsupported ${jobType} job`);
    if (typeof deliver !== "function") return Result.fail("financing email delivery unavailable");
    context.reportProgress?.({ stage: "deliver", stageIndex: 1, status: "running", message: `正在发送${progressLabel}邮件。` });
    const message = {
      entryId: String(job.payload?.entryId || "").trim(),
      entryRevision: Number(job.payload?.entryRevision || 0),
      eventId: String(job.payload?.eventId || "").trim()
    };
    return withRetry(async () => {
      const result = await deliver(message);
      if (result?.ok === false) throw new Error(result.error || `${progressLabel} delivery failed`);
      return result;
    }, {
      maxAttempts: boundedInteger(retryPolicy.maxAttempts, 3, 1, 10),
      baseDelayMs: boundedInteger(retryPolicy.baseDelayMs, 1_000, 0, 60_000),
      maxDelayMs: boundedInteger(retryPolicy.maxDelayMs, 10_000, 0, 300_000),
      backoff: "exponential",
      signal: context.signal,
      onRetry: ({ nextAttempt, error }) => context.reportProgress?.({
        stage: "deliver", stageIndex: 1, status: "running",
        message: `${progressLabel}邮件发送失败，准备第 ${nextAttempt} 次尝试：${error?.message || error}`
      })
    })();
  }

  return Object.freeze({ createEnqueueAdapter, enqueue, prepare, run });
}

function safeSegment(value) {
  return String(value || "").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 120) || "entry";
}

function boundedInteger(value, fallback, minimum, maximum) {
  const normalized = Number(value);
  return Number.isSafeInteger(normalized) && normalized >= minimum && normalized <= maximum ? normalized : fallback;
}

module.exports = { createFinancingEmailDeliveryJobDefinition };
