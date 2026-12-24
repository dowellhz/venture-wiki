"use strict";

const { isRemediationJobDeferred, isCompanyDirectoryClassificationJobDeferred } = require("../company/public.js");
const { WIKI_LINT_FACT_AUDIT_JOB_TYPE, REMEDIATION_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");
const {
  buildIngestWorkerSchedulingStatus,
  createIngestWorkerSchedulingService
} = require("./ingest-worker-scheduling-service.js");
const { DEFAULT_JOB_EXECUTION_TIMEOUT_MS_BY_TYPE, DEFAULT_JOB_TYPE_WEIGHTS } =
  require("./ingest-worker-job-scheduling-config.js");
const { withHardTimeout } = require("../shared/hard-timeout.js");
const {
  isCompanyDirectoryClassificationJob,
  isCompanyCeoRecoveryJobDeferred,
  isCompanyProfileRemediationJob,
  isEntrySearchIndexJob,
  isIndustryIngestJob,
  isIndustryResearchDraftReauditJob,
  isKnowledgeGapResearchJob,
  isMaterialVectorIndexJob,
  isPersonCeoEnrichmentJob,
  isServerOwnedRunningFeishuJob,
  isSourceVectorCleanupJob,
  isSupportedJob,
  isWebCorpusFrontierJob,
  isWikiLintJob,
  resolveWorkerJobPriority,
  runWorkerJob
} = require("./ingest-worker-job-runtime.js");

function createIngestWorkerService({
  lifecycle,
  persistentJobStore,
  loadEnvFile,
  envFile,
  pollMs = 5000,
  concurrency = 1,
  staleRunningMs = 10 * 60 * 1000,
  staleCleanupIntervalMs = 60 * 1000,
  industryJobTimeoutMs = 45 * 60 * 1000,
  recycleAfterJobs = 20,
  recyclePollMs = 100,
  queueWarningMs = 5 * 60 * 1000,
  sourceVectorCleanupMaxWaitMs = 2 * 60 * 1000,
  idleJobMaxWaitMsByType = {},
  jobExecutionTimeoutMsByType = DEFAULT_JOB_EXECUTION_TIMEOUT_MS_BY_TYPE,
  jobExecutionHardTimeoutGraceMs = 500,
  jobTypes,
  loadRuntime = null,
  additionalJobRunner = null,
  claimServerOwnedFeishuJobs = false,
  ingestService,
  runWebCorpusFrontier,
  entryWorkflowService,
  entryVersionApiService,
  personCeoEnrichmentService,
  companyCeoRecoveryJobService,
  wikiLintService = null,
  wikiLintFactAuditJobService = null,
  wikiLintRemediationJobService = null,
  indexModelBudgetContextService = null,
  radarModelBudgetContextService = null,
  materialVectorIndexer,
  runMaterialVectorIndexJob,
  entrySearchIndexService,
  entrySearchIndexCompletionService = null,
  companyDirectoryClassificationJobService,
  companyProfileRemediationJobService,
  companyProfileRemediationService,
  industryResearchDraftReauditService,
  runKnowledgeGapResearch,
  resumeMeetingPrepJob,
  resumeMeetingSumJob,
  readClientState,
  researchWikiLintFinding,
  vectorStore,
  postgresWikiStore,
  appendAuditEvent,
  now = () => new Date().toISOString(),
  getInvalidJobResumeReason = () => "",
  isCompanyProfileRemediationEnabled = () => true,
  isUsCompanyRadarPayload = () => false,
  refreshRuntimeUsCompanyRadarConfig = async () => {},
  beforePoll = async () => {},
  closeResources = async () => {},
  exit = () => {},
  log = () => {},
  reportError = () => {},
  setTimer = setInterval,
  clearTimer = clearInterval,
  delay = setTimeout
}) {
  let stopping = false;
  let timer = null;
  let completedJobCount = 0;
  let recycleRequested = false;
  let recyclePollScheduled = false;
  let pollPromise = null;
  let maintenancePromise = null;
  const maintenanceController = new AbortController();
  const schedulingStatus = { skippedPolls: 0, maintenanceStartedAt: "", maintenanceCompletedAt: "", maintenanceDurationMs: 0, maintenanceError: "" };
  const getSchedulingStatus = () => buildIngestWorkerSchedulingStatus({
    schedulingStatus, lifecycle, concurrency, pollMs, pollPromise, maintenancePromise, now
  });
  const fixedRuntime = {
    ingestService, runWebCorpusFrontier, entryWorkflowService, entryVersionApiService, personCeoEnrichmentService,
    companyCeoRecoveryJobService, wikiLintService, wikiLintFactAuditJobService, wikiLintRemediationJobService,
    indexModelBudgetContextService, radarModelBudgetContextService, materialVectorIndexer, runMaterialVectorIndexJob,
    entrySearchIndexService, entrySearchIndexCompletionService, companyDirectoryClassificationJobService,
    companyProfileRemediationJobService, companyProfileRemediationService, industryResearchDraftReauditService,
    vectorStore, postgresWikiStore, appendAuditEvent, now, isUsCompanyRadarPayload,
    refreshRuntimeUsCompanyRadarConfig, runKnowledgeGapResearch, resumeMeetingPrepJob, resumeMeetingSumJob,
    readClientState, researchWikiLintFinding
  };
  const resolveRuntime = createRuntimeResolver(loadRuntime, fixedRuntime);
  const runIngestJobWithTimeout = createIngestTimeoutRunner({
    lifecycle, industryJobTimeoutMs, delay, clearTimer
  });
  const runJobWithExecutionBudget = createJobExecutionBudgetRunner({
    lifecycle,
    timeoutMsByType: jobExecutionTimeoutMsByType,
    hardTimeoutGraceMs: jobExecutionHardTimeoutGraceMs,
    delay,
    clearTimer
  });
  const createRejectedResumeRunner = reason => wrapCompletedJob(createRejectedResumeHandler(reason));
  const scheduling = createIngestWorkerSchedulingService({
    lifecycle,
    persistentJobStore,
    staleRunningMs,
    staleCleanupIntervalMs,
    sourceVectorCleanupMaxWaitMs,
    idleJobMaxWaitMsByType,
    queueWarningMs,
    now,
    reportError,
    log,
    appendAuditEvent,
    getWorkerSchedulingStatus: getSchedulingStatus,
    jobTypes
  });
  const jobPriority = (job) => scheduling.resolveJobPriority(job, resolveWorkerJobPriority(job));

  async function start() {
    await scheduling.requeueExpiredRunningJobs(resolveNowMs(now)).catch(reportError);
    await lifecycle.cleanup({ staleRunningMs }).catch(reportError);
    scheduling.resetCleanupClock();
    // No SQL ran on the timed-out acquisition. Resume through the normal
    // scheduler so active-job guards and persisted claims still apply.
    await poll().catch(error => {
      if (error?.postgresFailure !== "acquire_timeout") throw error;
      reportError(error);
    });
    if (stopping) return;
    timer = setTimer(() => poll().catch(reportError), pollMs);
    log(`started; interval=${pollMs}ms; concurrency=${concurrency}`);
  }

  function poll() {
    if (stopping) return Promise.resolve();
    if (pollPromise) {
      schedulingStatus.skippedPolls += 1;
      return pollPromise;
    }
    pollPromise = Promise.resolve().then(runPoll).finally(() => { pollPromise = null; });
    return pollPromise;
  }

  function startMaintenance() {
    if (stopping || maintenancePromise) return;
    const startedAt = resolveNowMs(now);
    schedulingStatus.maintenanceStartedAt = new Date(startedAt).toISOString();
    schedulingStatus.maintenanceError = "";
    maintenancePromise = Promise.resolve()
      .then(() => stopping ? undefined : beforePoll({ signal: maintenanceController.signal }))
      .catch((error) => {
        schedulingStatus.maintenanceError = error?.message || String(error);
        reportError(error);
      })
      .finally(() => {
        schedulingStatus.maintenanceCompletedAt = now();
        schedulingStatus.maintenanceDurationMs = Math.max(0, resolveNowMs(now) - startedAt);
        maintenancePromise = null;
      });
  }

  async function runPoll() {
    if (stopping) return;
    if (loadEnvFile && envFile) await loadEnvFile(envFile, { override: true });
    if (recycleRequested) {
      if (lifecycle.activeCount() === 0) {
        await shutdown("worker_recycle");
      } else {
        scheduleRecyclePoll();
      }
      return;
    }
    startMaintenance();
    await scheduling.maintainPersistedJobsIfDue();
    if (stopping) return;
    const available = Math.max(0, concurrency - lifecycle.activeCount());
    if (!available) {
      await scheduling.observeQueueIfDue();
      return;
    }
    const jobTypes = await scheduling.resolveJobTypes();
    if (stopping) return;
    const claimStartedAt = resolveNowMs(now);
    const result = await lifecycle.resume(createRunner, {
      types: jobTypes,
      maxResume: concurrency,
      jobPriority,
      jobTypeWeights: DEFAULT_JOB_TYPE_WEIGHTS,
      shouldDeferRunningJob: (job) => !isServerOwnedRunningFeishuJob(job),
      demoteDeferredRunning: true,
      staleRunningMs
    }).catch(error => {
      schedulingStatus.lastClaim = { at: now(), durationMs: Math.max(0, resolveNowMs(now) - claimStartedAt), error: error?.message || String(error) };
      throw error;
    });
    schedulingStatus.lastClaim = {
      at: now(), durationMs: Math.max(0, resolveNowMs(now) - claimStartedAt),
      resumed: result.resumed?.length || 0, deferred: result.deferredJobs?.length || 0, conflicts: result.claimConflicts?.length || 0,
      unsupported: result.unsupportedJobs?.length || 0, error: ""
    };
    if (result.resumed?.length) log(`resumed jobs: ${result.resumed.join(", ")}`);
    if (result.staleJobs?.length) log(`stale jobs failed: ${result.staleJobs.join(", ")}`);
  }

  const createRunner = createWorkerJobRunner({
    additionalJobRunner, claimServerOwnedFeishuJobs, createRejectedResumeRunner,
    getInvalidJobResumeReason, isCompanyProfileRemediationEnabled, log, now,
    resolveRuntime, runIngestJobWithTimeout, runJobWithExecutionBudget, wrapCompletedJob
  });

  function wrapCompletedJob(runner) {
    return async (context) => {
      try {
        return await runner(context);
      } finally {
        completedJobCount += 1;
        maybeRequestRecycle();
      }
    };
  }

  function maybeRequestRecycle() {
    if (!recycleAfterJobs || completedJobCount < recycleAfterJobs) return;
    if (!recycleRequested) {
      recycleRequested = true;
      if (timer) clearTimer(timer);
    }
    scheduleRecyclePoll();
  }

  function scheduleRecyclePoll() {
    if (stopping || recyclePollScheduled) return;
    recyclePollScheduled = true;
    delay(() => {
      recyclePollScheduled = false;
      return poll().catch(reportError);
    }, recyclePollMs).unref?.();
  }

  async function shutdown(reason) {
    if (stopping) return;
    stopping = true;
    maintenanceController.abort();
    if (timer) clearTimer(timer);
    await markActiveJobsForResume(lifecycle, reason, reportError);
    await closeResources().catch(reportError);
    log("stopped");
    exit(0);
  }

  return { createRunner, poll, shutdown, start, jobPriority, getSchedulingStatus };
}

async function markActiveJobsForResume(lifecycle, reason, reportError) {
  const resume = await lifecycle.markForResume(reason).catch((error) => {
    reportError(error);
    return null;
  });
  if (resume?.ok === false) {
    reportError(new Error(`failed to mark active jobs resumable: ${(resume.failedJobIds || []).join(",")}`));
  }
}

function createWorkerJobRunner({
  additionalJobRunner, claimServerOwnedFeishuJobs, createRejectedResumeRunner,
  getInvalidJobResumeReason, isCompanyProfileRemediationEnabled, log, now,
  resolveRuntime, runIngestJobWithTimeout, runJobWithExecutionBudget, wrapCompletedJob
} = {}) {
  return function createRunner(job = {}) {
    const invalidReason = getInvalidJobResumeReason(job);
    if (invalidReason) return createRejectedResumeRunner(invalidReason);
    const additionalRunner = additionalJobRunner?.(job);
    if (typeof additionalRunner === "function") {
      return wrapCompletedJob((context) => runJobWithExecutionBudget(job, context, additionalRunner));
    }
    if (!isSupportedJob(job)) return null;
    const currentNowMs = resolveNowMs(now);
    if ([WIKI_LINT_FACT_AUDIT_JOB_TYPE, REMEDIATION_JOB_TYPE].includes(job.type)
      && Date.parse(job.payload?.notBefore || "") > currentNowMs) return null;
    if (isRemediationJobDeferred(job, currentNowMs)) return null;
    if (isCompanyDirectoryClassificationJobDeferred(job, currentNowMs)) return null;
    if (isCompanyCeoRecoveryJobDeferred(job, currentNowMs)) return null;
    if (isCompanyProfileRemediationJob(job) && !isCompanyProfileRemediationEnabled()) return null;
    if (isServerOwnedRunningFeishuJob(job) && !claimServerOwnedFeishuJobs) {
      log(`skip server-owned running feishu job: ${job.id}`);
      return null;
    }
    return wrapCompletedJob((context) => runJobWithExecutionBudget(job, context, async (guardedContext) => (
      runWorkerJob({
        job,
        context: guardedContext,
        runtime: await resolveRuntime(),
        runIngestJobWithTimeout
      })
    )));
  };
}

function createJobExecutionBudgetRunner({
  lifecycle,
  timeoutMsByType = {},
  hardTimeoutGraceMs = 500,
  delay = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  return async function runJobWithExecutionBudget(job, context = {}, task) {
    const timeoutMs = Number(timeoutMsByType?.[String(job?.type || "")]);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return task(context);
    const guarded = lifecycle.signalWithTimeout(context.signal, timeoutMs);
    const message = `${job.type} hard timeout after ${timeoutMs}ms`;
    try {
      return await withHardTimeout(
        () => task({ ...context, signal: guarded.signal }),
        timeoutMs + Math.max(0, Number(hardTimeoutGraceMs) || 0),
        message,
        {
          code: "JOB_EXECUTION_TIMEOUT",
          setTimer: delay,
          clearTimer,
          onTimeout: () => context.reportProgress?.({
            stage: "execution-timeout",
            stageIndex: 1,
            status: "failed",
            message: `${job.type} 超过执行预算，已停止并释放 worker。`,
            detail: `timeoutMs=${timeoutMs}`
          })
        }
      );
    } catch (error) {
      if (error?.code === "JOB_EXECUTION_TIMEOUT") {
        error.jobType = job.type;
        error.retryable = true;
        error.contentRetained = true;
      }
      throw error;
    } finally {
      guarded.clear?.();
    }
  };
}

function createRejectedResumeHandler(reason) {
  return (context) => {
    context.reportProgress?.({ stage: "rejected", stageIndex: 1, status: "failed", message: reason });
    throw new Error(reason);
  };
}

function createRuntimeResolver(loadRuntime, fixedRuntime) {
  let runtimePromise = null;
  return () => {
    if (typeof loadRuntime !== "function") return Promise.resolve(fixedRuntime);
    if (!runtimePromise) runtimePromise = Promise.resolve().then(() => loadRuntime()).catch((error) => {
      runtimePromise = null;
      throw error;
    });
    return runtimePromise;
  };
}

function createIngestTimeoutRunner({ lifecycle, industryJobTimeoutMs, delay, clearTimer }) {
  return async (job, context, task) => {
    if (!isIndustryIngestJob(job) || !Number.isFinite(industryJobTimeoutMs) || industryJobTimeoutMs <= 0) return task(context);
    let timedOut = false;
    const timeoutNotice = delay(() => {
      timedOut = true;
      context.reportProgress?.({ stage: "timeout", stageIndex: 1, status: "failed",
        message: `行业研究超过 ${formatDuration(industryJobTimeoutMs)} 未完成，已自动停止并继续下一个任务。`,
        detail: "可以稍后重新提交该行业，或调大 INGEST_INDUSTRY_JOB_TIMEOUT_MS。" });
    }, industryJobTimeoutMs);
    const guarded = lifecycle.signalWithTimeout(context.signal, industryJobTimeoutMs);
    try {
      return await task({ ...context, signal: guarded.signal });
    } catch (error) {
      if (!timedOut || !lifecycle.isAbortError(error)) throw error;
      const timeoutError = new Error(`行业研究超过 ${formatDuration(industryJobTimeoutMs)} 未完成，已自动停止并继续下一个任务。`);
      timeoutError.code = "INGEST_INDUSTRY_JOB_TIMEOUT";
      throw timeoutError;
    } finally {
      clearTimer(timeoutNotice);
      guarded.clear?.();
    }
  };
}
function resolveNowMs(now) {
  const value = Date.parse(typeof now === "function" ? now() : "");
  return Number.isFinite(value) ? value : Date.now();
}

function formatDuration(ms) {
  const minutes = Math.max(1, Math.round(Number(ms || 0) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

module.exports = {
  createIngestWorkerService,
  formatDuration,
  isEntrySearchIndexJob,
  isMaterialVectorIndexJob,
  isPersonCeoEnrichmentJob,
  isSourceVectorCleanupJob,
  isIndustryResearchDraftReauditJob,
  isKnowledgeGapResearchJob,
  isWebCorpusFrontierJob,
  isWikiLintJob,
  isCompanyDirectoryClassificationJob,
  isCompanyDirectoryClassificationJobDeferred,
  isCompanyProfileRemediationJob,
  isRemediationJobDeferred,
  isServerOwnedRunningFeishuJob
};
