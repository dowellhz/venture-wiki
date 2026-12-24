"use strict";

const {
  INDUSTRY_DOCUMENT_JOB_TYPES,
  INDUSTRY_PAPER_JOB_TYPE,
  INDUSTRY_PROSPECTUS_JOB_TYPE,
  isIndustryDocumentJob
} = require("./industry-document-job-types.js");
const { resolveProspectusJobPayload } = require("../industry-prospectus/prospectus-job-identity-service.js");

function createIndustryDocumentWorkerService({
  lifecycle,
  persistentJobStore,
  loadRuntime,
  healthStore = null,
  pollMs = 5000,
  concurrency = 1,
  queueWarningMs = 60_000,
  staleRunningMs = 75 * 60 * 1000,
  leaseDurationMs = 15 * 60 * 1000,
  reconcileStalePaperAnalyses = null,
  reconciliationIntervalMs = 5 * 60 * 1000,
  refreshConfig = async () => {},
  now = () => new Date().toISOString(),
  log = () => {},
  reportError = () => {},
  closeResources = async () => {},
  setTimer = setInterval,
  clearTimer = clearInterval,
  exit = () => {}
} = {}) {
  let timer = null;
  let stopping = false;
  let polling = false;
  let runtimePromise = null;
  let lastWarningKey = "";
  let lastReconciliationAt = 0;

  async function start() {
    await lifecycle.cleanup({ staleRunningMs }).catch(reportError);
    await reconcilePapers(true).catch(reportError);
    await healthStore?.update({
      status: "starting",
      consumerId: consumerId(),
      lastClaimError: "",
      lastPollError: "",
      activeJobs: 0,
      queuedJobs: 0,
      overdueJobs: 0
    });
    await poll();
    timer = setTimer(() => poll().catch(reportError), pollMs);
    timer.unref?.();
    log(`started; interval=${pollMs}ms; concurrency=${concurrency}; consumer=${consumerId()}`);
  }

  async function poll() {
    if (stopping || polling) return;
    polling = true;
    const pollAt = now();
    let phase = "read";
    try {
      await refreshConfig();
      await reconcilePapers().catch(reportError);
      const jobs = await readQueue();
      const metrics = summarizeQueue(jobs, { nowMs: Date.parse(pollAt), queueWarningMs });
      await healthStore?.update({
        status: "running",
        consumerId: consumerId(),
        backend: persistentJobStore?.getBackend?.() || "unknown",
        lastPollAt: pollAt,
        lastPollError: "",
        activeJobs: lifecycle.activeCount(),
        ...metrics
      });
      warnForOverdueQueue(jobs, metrics);
      const available = Math.max(0, concurrency - lifecycle.activeCount());
      if (!available || !jobs.length) return;
      phase = "claim";
      const claimAttemptAt = now();
      await healthStore?.update({ lastClaimAttemptAt: claimAttemptAt });
      const result = await lifecycle.resume(createRunner, {
        types: INDUSTRY_DOCUMENT_JOB_TYPES,
        maxResume: concurrency,
        demoteDeferredRunning: true,
        staleRunningMs,
        leaseDurationMs
      });
      if (result.resumed?.length) {
        const claimedAt = now();
        log(`claimed jobs: ${result.resumed.join(", ")}`);
        await healthStore?.update({
          status: "running",
          consumerId: consumerId(),
          lastPollAt: pollAt,
          lastClaimAt: claimedAt,
          lastClaimOutcome: "claimed",
          lastClaimError: "",
          activeJobs: lifecycle.activeCount(),
          claimConflictJobIds: result.claimConflicts || [],
          lastClaimedJobIds: result.resumed.slice(0, concurrency)
        });
      } else {
        await healthStore?.update({
          lastClaimOutcome: claimOutcome(result),
          claimConflictJobIds: result.claimConflicts || []
        });
      }
      if (result.staleJobs?.length) log(`stale jobs failed: ${result.staleJobs.join(", ")}`);
    } catch (error) {
      const message = String(error?.stack || error?.message || error);
      reportError(error);
      await healthStore?.update({
        status: "degraded",
        consumerId: consumerId(),
        lastPollAt: pollAt,
        [phase === "claim" ? "lastClaimError" : "lastPollError"]: String(error?.message || error)
      }).catch(() => {});
      log(`queue poll failed: ${message}`);
    } finally {
      polling = false;
    }
  }

  async function readQueue() {
    if (typeof persistentJobStore?.readRunnableJobs !== "function") {
      throw new Error("industry document worker requires readRunnableJobs");
    }
    return persistentJobStore.readRunnableJobs({
      types: INDUSTRY_DOCUMENT_JOB_TYPES,
      statuses: ["queued", "running"],
      limit: 100
    });
  }

  function createRunner(job = {}) {
    if (!isIndustryDocumentJob(job) || !job.payload) return null;
    return async (context) => {
      const runtime = await resolveRuntime();
      if (job.type === INDUSTRY_PAPER_JOB_TYPE) {
        const paperId = String(job.payload.paperId || "").trim();
        if (paperId && typeof runtime.paperWorkflowService.resumePaperAnalysis === "function") {
          return runtime.paperWorkflowService.resumePaperAnalysis(paperId, job.payload, context);
        }
        return runtime.paperWorkflowService.createPaperAnalysis(job.payload, context);
      }
      if (job.type === INDUSTRY_PROSPECTUS_JOB_TYPE) {
        const payload = resolveProspectusJobPayload(job.id, job.payload);
        return runtime.prospectusWorkflowService.resumeProspectusAnalysis(payload.prospectusId, payload, context);
      }
      throw new Error(`unsupported industry document job: ${job.type}`);
    };
  }

  function resolveRuntime() {
    if (!runtimePromise) {
      runtimePromise = Promise.resolve().then(() => loadRuntime()).catch((error) => {
        runtimePromise = null;
        throw error;
      });
    }
    return runtimePromise;
  }

  async function reconcilePapers(force = false) {
    if (typeof reconcileStalePaperAnalyses !== "function") return null;
    const nowMs = Date.parse(now());
    if (!force && lastReconciliationAt && nowMs - lastReconciliationAt < reconciliationIntervalMs) return null;
    lastReconciliationAt = Number.isFinite(nowMs) ? nowMs : Date.now();
    const result = await reconcileStalePaperAnalyses();
    if (result?.reconciled) {
      log(`stale paper analyses reconciled: ${result.reconciled}`);
    }
    return result;
  }

  function warnForOverdueQueue(jobs, metrics) {
    if (!metrics.overdueJobs) {
      lastWarningKey = "";
      return;
    }
    const ids = jobs.filter((job) => queueAgeMs(job) >= queueWarningMs).map((job) => job.id).filter(Boolean);
    const warningKey = ids.join(",");
    if (warningKey === lastWarningKey) return;
    lastWarningKey = warningKey;
    log(`queue overdue: jobs=${ids.join(",")} oldestQueueAgeMs=${metrics.oldestQueueAgeMs}`);
  }

  async function shutdown(reason = "shutdown", { exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimer(timer);
    await healthStore?.update({ status: "stopping", consumerId: consumerId(), shutdownReason: reason }).catch(() => {});
    await lifecycle.markForResume(reason).catch(reportError);
    await closeResources().catch(reportError);
    await healthStore?.update({ status: "stopped", consumerId: consumerId(), activeJobs: 0 }).catch(() => {});
    log(`stopped; reason=${reason}`);
    exit(exitCode);
  }

  return {
    createRunner,
    poll,
    reconcileIfDue: () => reconcilePapers(false),
    shutdown,
    start
  };
}

function summarizeQueue(jobs = [], { nowMs = Date.now(), queueWarningMs = 60_000 } = {}) {
  const safeJobs = Array.isArray(jobs) ? jobs : [];
  const queued = safeJobs.filter((job) => job?.status === "queued");
  const ages = queued.map((job) => queueAgeMs(job, nowMs));
  return {
    queuedJobs: queued.length,
    claimableJobs: safeJobs.filter((job) => isClaimableJob(job, nowMs)).length,
    activeLeasedJobs: safeJobs.filter((job) => hasActiveLease(job, nowMs)).length,
    oldestQueueAgeMs: ages.length ? Math.max(...ages) : 0,
    overdueJobs: ages.filter((age) => age >= queueWarningMs).length
  };
}

function claimOutcome(result = {}) {
  if (result.claimConflicts?.length) return "conflict";
  if (result.reconciled?.length) return "reconciled";
  if (result.unsupportedJobs?.length) return "unsupported";
  return result.candidateJobIds?.length ? "not_claimed" : "empty";
}

function isClaimableJob(job = {}, nowMs = Date.now()) {
  if (job.status === "queued") return true;
  if (job.status !== "running") return false;
  return !hasActiveLease(job, nowMs) || Boolean(job.shutdownAt);
}

function hasActiveLease(job = {}, nowMs = Date.now()) {
  const expiresAt = Date.parse(job.leaseExpiresAt || "");
  return Boolean(job.leaseId) && Number.isFinite(expiresAt) && expiresAt > nowMs && !job.shutdownAt;
}

function queueAgeMs(job = {}, nowMs = Date.now()) {
  const queuedAt = Date.parse(job.createdAt || job.startedAt || job.updatedAt || "");
  return Number.isFinite(queuedAt) ? Math.max(0, Number(nowMs) - queuedAt) : 0;
}

function consumerId() {
  return `industry-document:${process.pid}`;
}

module.exports = {
  claimOutcome,
  createIndustryDocumentWorkerService,
  isClaimableJob,
  queueAgeMs,
  summarizeQueue
};
