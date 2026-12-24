"use strict";

const { createHash } = require("node:crypto");

const FINANCING_REPORT_SCHEDULED_JOB_TYPE = "financing-report-scheduled-run";
const DEFAULT_MAX_FAILED_RETRIES = 2;

function createFinancingReportScheduleJobDispatcher({
  enqueueJob,
  findJob,
  maxFailedRetries = DEFAULT_MAX_FAILED_RETRIES
} = {}) {
  if (typeof enqueueJob !== "function") throw new TypeError("enqueueJob required");
  if (typeof findJob !== "function") throw new TypeError("findJob required");
  const retryLimit = boundedRetryLimit(maxFailedRetries);

  async function readScheduleState(scheduleKeys = []) {
    const uniqueKeys = [...new Set(scheduleKeys.map(normalizeScheduleKey).filter(Boolean))];
    const records = await Promise.all(uniqueKeys.map(async (scheduleKey) => ({
      scheduleKey,
      job: await findJob(financingReportScheduleJobId(scheduleKey))
    })));
    return {
      lastRuns: Object.fromEntries(records
        .filter(({ job }) => job)
        .map(({ scheduleKey, job }) => [scheduleKey, scheduleStateFromJob(job, retryLimit)]))
    };
  }

  async function dispatch(schedule) {
    const normalized = normalizeSchedule(schedule);
    const jobId = financingReportScheduleJobId(normalized.key);
    return enqueueJob(jobId, {
      type: FINANCING_REPORT_SCHEDULED_JOB_TYPE,
      payload: { schedule: normalized, scheduleRetryLimit: retryLimit },
      retryFailed: true,
      maxFailedRetries: retryLimit
    });
  }

  return Object.freeze({ dispatch, readScheduleState });
}

function createFinancingReportScheduledJobRunner({ executor } = {}) {
  if (typeof executor?.execute !== "function") {
    throw new TypeError("financing report executor required");
  }
  return function createRunner(job = {}) {
    if (job.type !== FINANCING_REPORT_SCHEDULED_JOB_TYPE) return null;
    return async (context = {}) => {
      const schedule = normalizeSchedule(job.payload?.schedule);
      context.reportProgress?.({
        stage: "financing-report-scheduled-run",
        stageIndex: 1,
        status: "running",
        message: `正在执行${reportKindLabel(schedule.kind)}任务。`
      });
      await context.checkpoint?.({ financingReportSchedule: checkpoint(schedule, "running") });
      try {
        const result = await executor.execute(schedule, { ...context, signal: context.signal });
        await context.checkpoint?.({ financingReportSchedule: checkpoint(schedule, "completed", result) });
        context.reportProgress?.({
          stage: "financing-report-scheduled-complete",
          stageIndex: 2,
          status: "completed",
          message: `${reportKindLabel(schedule.kind)}任务已完成。`
        });
        return { scheduleKey: schedule.key, ...result };
      } catch (error) {
        await context.checkpoint?.({
          financingReportSchedule: checkpoint(schedule, "failed", null, error)
        });
        throw error;
      }
    };
  };
}

function financingReportScheduleJobId(scheduleKey) {
  const key = normalizeScheduleKey(scheduleKey);
  if (!key) throw new TypeError("schedule key required");
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return `job_financing_report_schedule_${digest}`;
}

function scheduleStateFromJob(job = {}, retryLimit = DEFAULT_MAX_FAILED_RETRIES) {
  const retryAttempt = Math.max(0, Number(job.payload?._queueFailedRetryAttempt) || 0);
  const status = job.status === "failed" && retryAttempt >= retryLimit
    ? "retry_exhausted"
    : String(job.status || "");
  return {
    status,
    startedAt: job.startedAt || job.createdAt || "",
    finishedAt: job.completedAt || "",
    error: job.error || "",
    jobId: job.id || "",
    retryAttempt,
    retryLimit
  };
}

function normalizeSchedule(schedule = {}) {
  const key = normalizeScheduleKey(schedule.key);
  const kind = String(schedule.kind || "").trim();
  const from = String(schedule.from || "").trim();
  const to = String(schedule.to || "").trim();
  const title = String(schedule.title || "").trim();
  if (!key || !["weekly", "monthly", "semiannual"].includes(kind) || !from || !to || !title) {
    throw new TypeError("valid financing report schedule required");
  }
  return {
    key,
    kind,
    ...(schedule.variant ? { variant: String(schedule.variant).trim() } : {}),
    from,
    to,
    title
  };
}

function normalizeScheduleKey(value) {
  return String(value || "").trim();
}

function checkpoint(schedule, status, result = null, error = null) {
  return {
    scheduleKey: schedule.key,
    kind: schedule.kind,
    variant: schedule.variant || "",
    from: schedule.from,
    to: schedule.to,
    title: schedule.title,
    status,
    ...(result ? { result } : {}),
    ...(error ? { error: error.message || String(error) } : {}),
    updatedAt: new Date().toISOString()
  };
}

function reportKindLabel(kind) {
  if (kind === "weekly") return "融资周报";
  if (kind === "monthly") return "融资月报";
  return "融资半年报";
}

function boundedRetryLimit(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= 5
    ? number
    : DEFAULT_MAX_FAILED_RETRIES;
}

module.exports = {
  FINANCING_REPORT_SCHEDULED_JOB_TYPE,
  createFinancingReportScheduleJobDispatcher,
  createFinancingReportScheduledJobRunner,
  financingReportScheduleJobId,
  scheduleStateFromJob
};
