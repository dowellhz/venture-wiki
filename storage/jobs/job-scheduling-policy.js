const { queuedAgeMs } = require("./job-queue-metrics-service.js");
const ACTIVE_JOB_STATUSES = new Set(["queued", "running"]);
// Persisted lifecycle aging can improve any queued job by at most 40 points.
const OVERDUE_IDLE_JOB_PRIORITY = -100;

function selectIdleAwareJobTypes({
  jobs = [],
  jobTypes = [],
  idleOnlyTypes = [],
  maxWaitMsByType = {},
  overdueTypeOffset = 0,
  nowMs = Date.now()
} = {}) {
  const allTypes = uniqueStrings(jobTypes);
  if (!allTypes.length) return [];
  const idleTypes = new Set(uniqueStrings(idleOnlyTypes));
  if (!idleTypes.size) return allTypes;
  if (!hasPendingForegroundJob(jobs, { jobTypes: allTypes, idleOnlyTypes: idleTypes, nowMs })) return allTypes;
  const overdueTypes = new Set((Array.isArray(jobs) ? jobs : [])
    .filter((job) => idleTypes.has(String(job?.type || "")))
    .filter((job) => isJobOverdue(job, {
      nowMs,
      maxWaitMs: maxWaitMsByType?.[String(job?.type || "")]
    }))
    .map((job) => String(job.type)));
  const eligibleOverdueTypes = allTypes.filter((type) => overdueTypes.has(type));
  const selectedOverdueType = eligibleOverdueTypes.length
    ? eligibleOverdueTypes[normalizeOffset(overdueTypeOffset, eligibleOverdueTypes.length)]
    : "";
  return allTypes.filter((type) => !idleTypes.has(type) || type === selectedOverdueType);
}

function hasPendingForegroundJob(jobs = [], { jobTypes = [], idleOnlyTypes = [], nowMs = Date.now() } = {}) {
  const allTypes = new Set(uniqueStrings(jobTypes));
  const idleTypes = idleOnlyTypes instanceof Set ? idleOnlyTypes : new Set(uniqueStrings(idleOnlyTypes));
  return (Array.isArray(jobs) ? jobs : []).some((job) => {
    const type = String(job?.type || "");
    if (!allTypes.has(type) || idleTypes.has(type)) return false;
    if (job?.status === "queued" && Date.parse(job.payload?.notBefore || "") > Number(nowMs)) return false;
    return ACTIVE_JOB_STATUSES.has(String(job?.status || ""));
  });
}

function uniqueStrings(values = []) {
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const text = String(value || "").trim();
    if (text) seen.add(text);
  }
  return Array.from(seen);
}

function normalizeOffset(value, size) {
  const offset = Number(value);
  if (!Number.isFinite(offset) || size <= 0) return 0;
  return Math.max(0, Math.floor(offset)) % size;
}

function isJobOverdue(job = {}, { nowMs = Date.now(), maxWaitMs = 0 } = {}) {
  if (String(job.status || "") !== "queued") return false;
  const limit = Number(maxWaitMs);
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const age = queuedAgeMs(job, nowMs);
  return Number.isFinite(age) && age >= limit;
}

function resolveIdleAwareJobPriority(job = {}, {
  idleOnlyTypes = [],
  maxWaitMsByType = {},
  nowMs = Date.now(),
  basePriority,
  overduePriority = OVERDUE_IDLE_JOB_PRIORITY
} = {}) {
  const resolvedBasePriority = Number(basePriority);
  const type = String(job?.type || "");
  if (!new Set(uniqueStrings(idleOnlyTypes)).has(type)) return resolvedBasePriority;
  if (!isJobOverdue(job, { nowMs, maxWaitMs: maxWaitMsByType?.[type] })) return resolvedBasePriority;
  const resolvedOverduePriority = Number(overduePriority);
  if (!Number.isFinite(resolvedOverduePriority)) return resolvedBasePriority;
  return Number.isFinite(resolvedBasePriority)
    ? Math.min(resolvedBasePriority, resolvedOverduePriority)
    : resolvedOverduePriority;
}

module.exports = {
  OVERDUE_IDLE_JOB_PRIORITY,
  selectIdleAwareJobTypes,
  hasPendingForegroundJob,
  isJobOverdue,
  resolveIdleAwareJobPriority
};
