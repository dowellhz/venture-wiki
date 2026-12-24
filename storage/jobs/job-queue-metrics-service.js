"use strict";

function summarizeJobQueueMetrics(jobs = [], { nowMs = Date.now(), windowMs = 60 * 60 * 1000 } = {}) {
  const byType = new Map();
  for (const job of jobs || []) {
    const type = String(job?.type || "unknown");
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push(job);
  }
  return Array.from(byType.entries()).map(([type, values]) => {
    const queued = values.filter((job) => job.status === "queued");
    const deferred = queued.filter((job) => Date.parse(job.payload?.notBefore || "") > Number(nowMs));
    const runnableQueued = queued.filter((job) => !(Date.parse(job.payload?.notBefore || "") > Number(nowMs)));
    const running = values.filter((job) => job.status === "running");
    const completed = values.filter((job) => job.status === "completed" && isWithinWindow(job.completedAt, nowMs, windowMs));
    const failed = values.filter((job) => job.status === "failed" && isWithinWindow(job.completedAt || job.updatedAt, nowMs, windowMs));
    const ages = runnableQueued.map((job) => queuedAgeMs(job, nowMs)).filter(Number.isFinite).sort((a, b) => a - b);
    return {
      type,
      queued: queued.length,
      deferred: deferred.length,
      runnableQueued: runnableQueued.length,
      running: running.length,
      queueAgeMs: {
        p50: percentile(ages, 0.5),
        p95: percentile(ages, 0.95),
        max: ages.at(-1) || 0
      },
      claimedLastHour: running.length + completed.length + failed.length,
      completedLastHour: completed.length,
      failedLastHour: failed.length
    };
  }).sort((left, right) => left.type.localeCompare(right.type));
}

function queuedAgeMs(job, nowMs) {
  const createdAt = Date.parse(job.createdAt || job.startedAt || job.updatedAt || "");
  const notBefore = Date.parse(job.payload?.notBefore || "");
  const at = Number.isFinite(notBefore)
    ? (Number.isFinite(createdAt) ? Math.max(createdAt, notBefore) : notBefore)
    : createdAt;
  return Number.isFinite(at) ? Math.max(0, Number(nowMs) - at) : Number.NaN;
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * ratio) - 1));
  return values[index];
}

function isWithinWindow(value, nowMs, windowMs) {
  const at = Date.parse(value || "");
  return Number.isFinite(at) && Number(nowMs) - at >= 0 && Number(nowMs) - at <= windowMs;
}

module.exports = {
  percentile,
  queuedAgeMs,
  summarizeJobQueueMetrics
};
