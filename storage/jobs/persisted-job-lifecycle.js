const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { transitionJobRecord } = require("./job-state-machine.js");

function createPersistedJobLifecycle({
  activeJobs,
  sanitizeProgressEvent,
  retainProgressEvents,
  defaultStaleRunningMs = 10 * 60 * 1000
}) {
  function shouldResumeJob(job, options = {}) {
    const resumableTypes = new Set(options.types || ["ingest-materials"]);
    if (!resumableTypes.has(String(job?.type || ""))) return false;
    if (!["queued", "running"].includes(String(job?.status || ""))) return false;
    if (job.status === "running" && options.reclaimExpiredLeases) {
      const expiry = Date.parse(job.leaseExpiresAt || "");
      return !job.leaseId || Boolean(job.shutdownAt) || !Number.isFinite(expiry) || expiry <= (options.nowMs ?? Date.now());
    }
    if (isStalePersistedJob(job, options)) return false;
    return true;
  }

  function normalizePersistedRunningJobs(state, options = {}) {
    const jobs = Array.isArray(state.jobs) ? state.jobs : [];
    const staleJobs = [];
    const resumableJobs = [];
    state.jobs = jobs.map((job) => {
      if (options.reclaimExpiredLeases || !isStalePersistedJob(job, options)) {
        if (shouldResumeJob(job, options)) resumableJobs.push(job);
        return job;
      }
      const failed = markPersistedJobFailed(job, Date.now(), "任务长时间无心跳，服务重启时已自动终止。");
      staleJobs.push(failed);
      return failed;
    });
    return { jobs: resumableJobs, staleJobs };
  }

  function prioritizePersistedJobs(jobs = [], options = {}) {
    const list = Array.isArray(jobs) ? jobs.slice() : [];
    if (typeof options.compareJobs === "function") {
      return list.sort(options.compareJobs);
    }
    if (typeof options.jobPriority !== "function") return list;
    return fairSchedulePersistedJobs(list, {
      priority: options.jobPriority,
      nowMs: options.nowMs,
      weights: options.jobTypeWeights
    });
  }

  function compareJobs(left, right, priority, nowMs) {
    const leftPriority = effectivePriority(left, priority, nowMs);
    const rightPriority = effectivePriority(right, priority, nowMs);
    if (Number.isFinite(leftPriority) && Number.isFinite(rightPriority) && leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }
    const leftCreated = Date.parse(left?.createdAt || left?.startedAt || left?.updatedAt || "");
    const rightCreated = Date.parse(right?.createdAt || right?.startedAt || right?.updatedAt || "");
    if (Number.isFinite(leftCreated) && Number.isFinite(rightCreated) && leftCreated !== rightCreated) {
      return leftCreated - rightCreated;
    }
    return String(left?.id || "").localeCompare(String(right?.id || ""));
  }

  function fairSchedulePersistedJobs(list, { priority, nowMs = Date.now(), weights = {} } = {}) {
    const groups = new Map();
    for (const job of list) {
      const type = String(job?.type || "unknown");
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(job);
    }
    for (const jobs of groups.values()) jobs.sort((left, right) => compareJobs(left, right, priority, nowMs));
    const orderedTypes = Array.from(groups.keys()).sort((left, right) => (
      compareJobs(groups.get(left)[0], groups.get(right)[0], priority, nowMs)
    ));
    const scheduled = [];
    while (scheduled.length < list.length) {
      for (const type of orderedTypes) {
        const jobs = groups.get(type);
        const quota = Math.max(1, Math.min(5, Number(weights?.[type] || (type === "ingest-materials" ? 2 : 1))));
        scheduled.push(...jobs.splice(0, quota));
      }
    }
    return scheduled;
  }

  function effectivePriority(job, priority, nowMs) {
    const base = Number(priority(job));
    if (!Number.isFinite(base)) return base;
    if (String(job?.status || "") !== "queued") return base;
    const queuedAt = Date.parse(job.createdAt || job.startedAt || job.updatedAt || "");
    if (!Number.isFinite(queuedAt)) return base;
    const agingBoost = Math.min(40, Math.max(0, Number(nowMs) - queuedAt) / (2 * 60 * 1000));
    return base - agingBoost;
  }

  function demoteDeferredRunningJobs(state, jobs = [], resumedIds = new Set(), options = {}) {
    const deferredIds = new Set((Array.isArray(jobs) ? jobs : [])
      .filter((job) => job?.id && job.status === "running" && !activeJobs.has(job.id) && !resumedIds.has(job.id))
      .filter((job) => typeof options.shouldDeferRunningJob === "function" ? options.shouldDeferRunningJob(job) !== false : true)
      .map((job) => job.id));
    if (!deferredIds.size) return [];
    const now = new Date().toISOString();
    state.jobs = (Array.isArray(state.jobs) ? state.jobs : []).map((job) => {
      if (!deferredIds.has(job?.id)) return job;
      const transitioned = transitionJobRecord(job, {
        ...job,
        status: "queued",
        updatedAt: now,
        shutdownAt: job.shutdownAt || now,
        shutdownReason: job.shutdownReason || "deferred-by-priority",
        progress: sanitizeProgressEvent({
          ...(job.progress || {}),
          stage: "queued",
          status: "queued",
          message: "任务已回到后台队列，等待 worker 执行。",
          updatedAt: now
        }),
        progressEvents: retainProgressEvents([...(job.progressEvents || []), {
          stage: "queued",
          status: "queued",
          message: "任务已回到后台队列，等待 worker 执行。",
          updatedAt: now
        }])
      }, { allowRequeue: true });
      return transitioned.ok ? transitioned.getValue() : job;
    });
    return Array.from(deferredIds);
  }

  function isStalePersistedJob(job, options = {}) {
    if (String(job?.status || "") !== "running") return false;
    const staleRunningMs = normalizeOptionalPositiveNumber(options.staleRunningMs ?? options.maxResumeAgeMs)
      || defaultStaleRunningMs;
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const referenceMs = Date.parse(job?.heartbeatAt || job?.updatedAt || job?.shutdownAt || job?.startedAt || "");
    return Number.isFinite(referenceMs) && nowMs - referenceMs > staleRunningMs;
  }

  function markPersistedJobFailed(job, nowMs, error) {
    const completedAt = new Date(nowMs).toISOString();
    const transitioned = transitionJobRecord(job, {
      ...job,
      status: "failed",
      error,
      completedAt,
      updatedAt: completedAt,
      heartbeatAt: job?.heartbeatAt || job?.updatedAt || completedAt,
      progress: sanitizeProgressEvent(job?.progress || null),
      progressEvents: retainProgressEvents(job?.progressEvents || [])
    });
    return transitioned.ok ? transitioned.getValue() : job;
  }

  function buildResumeProgressEvent(metadata = {}, job = {}) {
    return sanitizeProgressEvent({
      stage: "resume",
      stageIndex: Number.isFinite(Number(metadata.stageIndex)) ? Number(metadata.stageIndex) : null,
      message: "服务重启后已恢复任务，正在继续处理。",
      detail: job.previousShutdownAt ? `上次中断时间：${job.previousShutdownAt}` : "",
      status: "running",
      updatedAt: new Date().toISOString()
    });
  }

  return {
    buildResumeProgressEvent,
    demoteDeferredRunningJobs,
    isStalePersistedJob,
    markPersistedJobFailed,
    mergeCheckpoint,
    normalizeNonNegativeNumber,
    normalizeOptionalPositiveNumber,
    normalizePersistedRunningJobs,
    normalizePositiveNumber,
    persistedJobListLimit,
    prioritizePersistedJobs,
    shouldResumeJob
  };
}

function mergeCheckpoint(current, patch) {
  if (!patch || typeof patch !== "object") return current || null;
  return {
    ...(current && typeof current === "object" ? current : {}),
    ...patch,
    openDeepResearch: {
      ...((current && current.openDeepResearch) || {}),
      ...(patch.openDeepResearch || {})
    }
  };
}

function normalizePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function normalizeOptionalPositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeNonNegativeNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}

function persistedJobListLimit() {
  const value = Number(getRuntimeEnvValue("WIKI_JOBS_READ_LIMIT") || 1000);
  if (!Number.isFinite(value) || value < 200) return 1000;
  return Math.min(Math.floor(value), 5000);
}

module.exports = { createPersistedJobLifecycle };
