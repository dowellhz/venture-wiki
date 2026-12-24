const { readFile } = require("node:fs/promises");

const ACTIVE_STATUSES = new Set(["queued", "running"]);

function createWorkerIdleGate({
  readJobs = async () => [],
  readBatchQueueOverview = async () => null,
  readBusySignals = async () => [],
  ignoredJobTypes = []
} = {}) {
  const ignoredTypes = new Set((ignoredJobTypes || []).map((type) => String(type || "").trim()).filter(Boolean));

  async function checkIdle() {
    const jobs = await safeRead(readJobs, []);
    const activeJobs = (Array.isArray(jobs) ? jobs : []).filter((job) => (
      ACTIVE_STATUSES.has(String(job?.status || "")) && !ignoredTypes.has(String(job?.type || ""))
    ));
    if (activeJobs.length) return { idle: false, reason: "active-jobs", activeJobs: activeJobs.map(summarizeJob) };
    const batch = await safeRead(readBatchQueueOverview, null);
    const batchPending = Number(batch?.pending || 0);
    const batchRunning = Number(batch?.running || 0);
    if (batchPending > 0 || batchRunning > 0) return { idle: false, reason: "batch-ingest-active", batch: { pending: batchPending, running: batchRunning } };
    const busySignals = (await safeRead(readBusySignals, []) || []).filter(Boolean);
    if (busySignals.length) return { idle: false, reason: "worker-lock-active", busySignals };
    return { idle: true, reason: "idle" };
  }

  return { checkIdle };
}

async function safeRead(fn, fallback) {
  try {
    return typeof fn === "function" ? await fn() : fallback;
  } catch {
    return fallback;
  }
}

function summarizeJob(job = {}) {
  return {
    id: String(job.id || job.jobId || ""),
    type: String(job.type || ""),
    status: String(job.status || "")
  };
}

function createLockFileBusyReader(lockFiles = [], { now = () => Date.now(), staleMs = 2 * 60 * 60 * 1000 } = {}) {
  const files = (lockFiles || []).map((file) => String(file || "").trim()).filter(Boolean);
  return async function readLockSignals() {
    const signals = [];
    for (const file of files) {
      const lock = await readLockFile(file);
      if (!lock || !isActiveLock(lock, { now, staleMs })) continue;
      signals.push({ type: "lock-file", file, pid: Number(lock.pid), reason: String(lock.reason || "") });
    }
    return signals;
  };
}

async function readLockFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function isActiveLock(lock = {}, { now = () => Date.now(), staleMs = 2 * 60 * 60 * 1000 } = {}) {
  const lockedAt = Date.parse(String(lock.at || ""));
  if (!Number.isFinite(lockedAt) || now() - lockedAt > staleMs) return false;
  return isProcessAlive(lock.pid);
}

function isProcessAlive(pid) {
  const normalized = Number(pid);
  if (!Number.isFinite(normalized) || normalized <= 0) return false;
  try {
    process.kill(normalized, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

module.exports = {
  createWorkerIdleGate,
  createLockFileBusyReader,
  isActiveLock,
  ACTIVE_STATUSES
};
