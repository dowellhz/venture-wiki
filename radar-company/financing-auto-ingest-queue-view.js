"use strict";

const { jobOccupiesRadarIngestCapacity } = require("./auto-ingest-utils.js");

function annotateFinancingAutoIngestQueue(candidates = [], options = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const maxActiveJobs = positiveInteger(options.config?.autoIngestMaxActiveJobs, 1);
  const currentTimeMs = resolveCurrentTime(options.now);
  const jobsById = indexJobsById(options.ingestJobs);
  const activeJobs = countActiveJobs(list, options.ingestJobs, { nowMs: currentTimeMs });
  const availableSlots = Math.max(0, maxActiveJobs - activeJobs);
  let queuePosition = 0;
  return list.map((candidate) => {
    if (candidate.autoIngestStatus === "running") {
      const jobId = String(candidate.autoIngestJobId || "").trim();
      const jobStatus = String(jobsById.get(jobId)?.status || "");
      const queueState = jobStatus === "queued" ? "queued" : "running";
      return withQueue(candidate, queueState, {
        activeJobs,
        maxActiveJobs,
        position: 0,
        reason: jobStatus === "queued" ? "job-queued" : "active-job"
      });
    }
    if (candidate.autoIngestStatus === "retrying") {
      const nextRetryAtMs = Date.parse(candidate.autoIngestNextRetryAt || "");
      if (Number.isFinite(nextRetryAtMs) && nextRetryAtMs > currentTimeMs) {
        return withQueue(candidate, "scheduled", {
          activeJobs,
          maxActiveJobs,
          position: 0,
          nextRetryAt: candidate.autoIngestNextRetryAt,
          reason: "retry-not-due"
        });
      }
    }
    if (!isQueueEligible(candidate)) return candidate;
    queuePosition += 1;
    const ready = queuePosition <= availableSlots;
    return withQueue(candidate, ready ? "ready" : "waiting-for-slot", {
      activeJobs,
      maxActiveJobs,
      position: queuePosition,
      nextRetryAt: "",
      reason: ready ? "awaiting-worker-cycle" : "active-job-limit"
    });
  });
}

function indexJobsById(jobs = []) {
  return new Map((Array.isArray(jobs) ? jobs : [])
    .map((job) => [String(job?.id || job?.jobId || "").trim(), job])
    .filter(([jobId]) => Boolean(jobId)));
}

function isQueueEligible(candidate = {}) {
  if (candidate.entryId || candidate.autoIngestEntryId) return false;
  if (candidate.status === "已归档" || candidate.archivedAt || candidate.archiveReason) return false;
  if (candidate.autoIngestBlock?.blocked) return false;
  return !candidate.autoIngestStatus || candidate.autoIngestStatus === "retrying";
}

function countActiveJobs(candidates, ingestJobs = [], options = {}) {
  const jobIds = new Set();
  const knownJobIds = new Set();
  let anonymousJobs = 0;
  for (const job of Array.isArray(ingestJobs) ? ingestJobs : []) {
    if (!["queued", "running"].includes(String(job?.status || ""))) continue;
    const jobId = String(job?.id || job?.jobId || "").trim();
    if (jobId) knownJobIds.add(jobId);
    if (!jobOccupiesRadarIngestCapacity(job, options)) continue;
    if (jobId) jobIds.add(jobId);
    else anonymousJobs += 1;
  }
  for (const candidate of candidates) {
    if (candidate?.autoIngestStatus !== "running") continue;
    const jobId = String(candidate.autoIngestJobId || "").trim();
    if (jobId) {
      if (!knownJobIds.has(jobId)) jobIds.add(jobId);
    } else {
      anonymousJobs += 1;
    }
  }
  return jobIds.size + anonymousJobs;
}

function withQueue(candidate, state, detail) {
  return {
    ...candidate,
    autoIngestQueue: {
      state,
      ...detail
    }
  };
}

function resolveCurrentTime(now) {
  if (typeof now !== "function") return Date.now();
  const value = now();
  return value instanceof Date ? value.getTime() : Number(value);
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

module.exports = {
  annotateFinancingAutoIngestQueue,
  countActiveJobs,
  isQueueEligible
};
