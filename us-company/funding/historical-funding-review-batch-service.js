"use strict";

const { randomUUID } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const {
  DEFAULT_BUDGET,
  DESIGN_VERSION,
  PROMPT_VERSION,
  buildBatchIdentity,
  buildSummary,
  createCheckpoint,
  hasRetryableTargets,
  isoNow,
  mergeCompanyCheckpoint,
  nextPendingCompanyId,
  normalizeBudget,
  progressPayload,
  remainingMs,
  restoreCheckpoint,
  unique
} = require("./historical-funding-review-batch-checkpoint.js");

const JOB_TYPE = "us-company-historical-funding-review";

function createHistoricalFundingReviewBatchService({
  store,
  reviewCompany,
  nowMs = () => Date.now(),
  createLeaseId = () => `lease_us_funding_review_${randomUUID()}`,
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  assertDependencies(store, reviewCompany);

  async function run({ companies = [], options = {}, reviewDeps = {}, modelRevision = "" } = {}) {
    const targets = Array.isArray(companies) ? companies.filter((company) => company?.id) : [];
    const budget = normalizeBudget(options);
    const identity = buildBatchIdentity(targets, options, modelRevision);
    let job = await prepareJob(identity, targets, budget, options);
    if (!job) return Result.fail("历史融资复核任务初始化失败", { jobId: identity.jobId });
    if (job.cached) return job.result;
    const leaseId = createLeaseId();
    job = await store.claimJob(identity.jobId, {
      expectedVersion: job.version,
      leaseId,
      leaseDurationMs: budget.maxBatchMs + 60 * 1000
    });
    if (!job) return Result.fail("历史融资复核任务已由另一个进程执行", { jobId: identity.jobId });

    const checkpoint = restoreCheckpoint(job.checkpoint, identity, budget, targets, nowMs);
    checkpoint.retryCount += 1;
    checkpoint.status = "running";
    checkpoint.failureReason = "";
    checkpoint.updatedAt = isoNow(nowMs);
    const startedMs = nowMs();

    for (const company of targets) {
      if (checkpoint.completedCompanyIds.includes(company.id)) continue;
      if (nowMs() - startedMs >= budget.maxBatchMs) {
        checkpoint.status = "budget_exhausted";
        checkpoint.failureReason = "batch_time_budget_exhausted";
        checkpoint.nextCompanyId = company.id;
        return finalizeFailure(job, checkpoint, identity, leaseId, "历史融资复核达到批次时间预算");
      }
      const attempt = Number(checkpoint.attemptsByCompanyId[company.id] || 0) + 1;
      checkpoint.attemptsByCompanyId[company.id] = attempt;
      const result = await reviewCompanyWithBudget({
        company,
        maxCompanyMs: Math.min(budget.maxCompanyMs, remainingMs(startedMs, budget.maxBatchMs, nowMs)),
        reviewDeps,
        options,
        resumeCheckpoint: checkpoint.companyCheckpointsById[company.id] || null,
        reviewCompany,
        setTimer,
        clearTimer,
        onStageCheckpoint: async (stageCheckpoint) => {
          checkpoint.companyCheckpointsById[company.id] = mergeCompanyCheckpoint(
            checkpoint.companyCheckpointsById[company.id],
            stageCheckpoint,
            nowMs
          );
          checkpoint.updatedAt = isoNow(nowMs);
          job = await persistRunningJob(job, checkpoint, identity, leaseId, company, stageCheckpoint.stage);
          if (!job || job.conflict || job.transitionRejected) {
            const error = new Error("历史融资复核阶段 checkpoint 写入冲突");
            error.code = "CHECKPOINT_WRITE_CONFLICT";
            throw error;
          }
        }
      });
      checkpoint.resultsByCompanyId[company.id] = result;
      if (result.ok || attempt >= budget.maxCompanyAttempts) {
        checkpoint.completedCompanyIds = unique([...checkpoint.completedCompanyIds, company.id]);
      }
      if (!result.ok) checkpoint.failedCompanyIds = unique([...checkpoint.failedCompanyIds, company.id]);
      else checkpoint.failedCompanyIds = checkpoint.failedCompanyIds.filter((id) => id !== company.id);
      checkpoint.nextCompanyId = nextPendingCompanyId(targets, checkpoint.completedCompanyIds);
      checkpoint.updatedAt = isoNow(nowMs);
      job = await persistRunningJob(job, checkpoint, identity, leaseId, company);
      if (!job || job.conflict || job.transitionRejected) {
        return Result.fail("历史融资复核 checkpoint 写入冲突", {
          jobId: identity.jobId,
          summary: buildSummary(checkpoint, targets, identity)
        });
      }
    }

    const summary = buildSummary(checkpoint, targets, identity);
    if (summary.failed > 0) {
      checkpoint.status = summary.retryable > 0 ? "partial_failure" : "retry_exhausted";
      checkpoint.failureReason = summary.retryable > 0
        ? "company_review_failed"
        : "company_retry_budget_exhausted";
      return finalizeFailure(job, checkpoint, identity, leaseId, "部分历史融资公司复核失败");
    }
    checkpoint.status = "completed";
    checkpoint.failureReason = "";
    checkpoint.nextCompanyId = "";
    checkpoint.updatedAt = isoNow(nowMs);
    const completedSummary = buildSummary(checkpoint, targets, identity);
    job = await persistTerminalCheckpoint(job, checkpoint, identity, leaseId, completedSummary);
    if (!job || job.conflict || job.transitionRejected) {
      return Result.fail("历史融资复核完成 checkpoint 写入冲突", {
        jobId: identity.jobId,
        summary: completedSummary
      });
    }
    const finalized = await store.finalizeJob({
      ...job,
      status: "completed",
      checkpoint,
      result: { summary: completedSummary },
      error: "",
      outcome: "review_completed",
      completedAt: checkpoint.updatedAt,
      updatedAt: checkpoint.updatedAt,
      heartbeatAt: checkpoint.updatedAt,
      leaseId
    });
    if (finalized?.conflict) return Result.fail("历史融资复核完成态写入冲突", { jobId: identity.jobId });
    return Result.ok({ ...completedSummary, checkpointRestored: checkpoint.restored === true });
  }

  async function prepareJob(identity, targets, budget, options) {
    const existing = await store.findJob(identity.jobId);
    if (existing?.status === "completed") {
      return {
        cached: true,
        result: Result.ok({
          ...(existing.result?.summary || buildSummary(existing.checkpoint || {}, targets, identity)),
          checkpointRestored: true,
          cached: true
        })
      };
    }
    if (existing?.status === "cancelled") {
      return {
        cached: true,
        result: Result.fail("历史融资复核任务已取消", { jobId: identity.jobId })
      };
    }
    if (existing?.status === "failed" && !hasRetryableTargets(existing.checkpoint, budget)) {
      return {
        cached: true,
        result: Result.fail("历史融资复核重试预算已耗尽", {
          jobId: identity.jobId,
          summary: existing.result?.summary || buildSummary(existing.checkpoint || {}, targets, identity),
          cached: true
        })
      };
    }
    if (existing?.status === "failed") {
      return store.upsertJob({
        ...existing,
        status: "queued",
        error: "",
        outcome: "",
        completedAt: "",
        updatedAt: isoNow(nowMs)
      }, { allowFailedRetry: true });
    }
    if (existing) return existing;
    const checkpoint = createCheckpoint(identity, budget, targets, nowMs);
    return store.upsertJob({
      id: identity.jobId,
      type: JOB_TYPE,
      status: "queued",
      payload: {
        mode: options.execute ? "execute" : "dry-run",
        companyIds: targets.map((company) => company.id),
        inputRevision: identity.inputRevision
      },
      checkpoint,
      progress: progressPayload(checkpoint, targets),
      progressEvents: [],
      result: null,
      error: "",
      createdAt: checkpoint.createdAt,
      updatedAt: checkpoint.updatedAt,
      version: 0
    });
  }

  async function persistRunningJob(job, checkpoint, identity, leaseId, company, stage = "company_reviewed") {
    const updatedAt = checkpoint.updatedAt;
    return store.upsertJob({
      ...job,
      status: "running",
      checkpoint,
      progress: progressPayload(checkpoint, identity.targets || [], company),
      progressEvents: [...(job.progressEvents || []), {
        stage,
        status: stage === "company_reviewed"
          ? (checkpoint.resultsByCompanyId[company.id]?.ok ? "completed" : "failed")
          : "completed",
        companyId: company.id,
        companyName: company.title || "",
        updatedAt
      }].slice(-20),
      updatedAt,
      heartbeatAt: updatedAt,
      leaseId
    });
  }

  async function finalizeFailure(job, checkpoint, identity, leaseId, error) {
    checkpoint.updatedAt = isoNow(nowMs);
    const summary = buildSummary(checkpoint, identity.targets || [], identity);
    job = await persistTerminalCheckpoint(job, checkpoint, identity, leaseId, summary);
    if (!job || job.conflict || job.transitionRejected) {
      return Result.fail("历史融资复核失败 checkpoint 写入冲突", { jobId: identity.jobId, summary });
    }
    const finalized = await store.finalizeJob({
      ...job,
      status: "failed",
      checkpoint,
      result: { summary },
      error,
      outcome: checkpoint.status,
      completedAt: checkpoint.updatedAt,
      updatedAt: checkpoint.updatedAt,
      heartbeatAt: checkpoint.updatedAt,
      leaseId
    });
    if (finalized?.conflict) return Result.fail("历史融资复核失败态写入冲突", { jobId: identity.jobId, summary });
    return Result.fail(error, { ...summary, checkpointRestored: checkpoint.restored === true });
  }

  async function persistTerminalCheckpoint(job, checkpoint, identity, leaseId, summary) {
    return store.upsertJob({
      ...job,
      status: "running",
      checkpoint,
      progress: progressPayload(checkpoint, identity.targets || []),
      result: { summary },
      updatedAt: checkpoint.updatedAt,
      heartbeatAt: checkpoint.updatedAt,
      leaseId
    });
  }

  return { run };
}

async function reviewCompanyWithBudget({
  company,
    maxCompanyMs,
    reviewDeps,
    options,
    resumeCheckpoint,
  onStageCheckpoint,
  reviewCompany,
  setTimer,
  clearTimer
}) {
    const controller = new AbortController();
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimer(() => {
        controller.abort(new Error("company_review_time_budget_exhausted"));
        const error = new Error(`公司融资复核超过 ${maxCompanyMs}ms 时间预算`);
        error.code = "COMPANY_REVIEW_TIMEOUT";
        reject(error);
      }, Math.max(1, maxCompanyMs));
    });
    try {
      return await Promise.race([
        reviewCompany(company, {
          ...reviewDeps,
          options,
          signal: controller.signal,
          resumeCheckpoint,
          onStageCheckpoint
        }),
        timeout
      ]);
    } catch (error) {
      return Result.fail(error, {
        id: company.id,
        title: company.title,
        written: false,
        retryable: error?.code === "COMPANY_REVIEW_TIMEOUT" || error?.name === "AbortError"
      });
    } finally {
      clearTimer(timer);
    }
}

function assertDependencies(store, reviewCompany) {
  const required = ["findJob", "upsertJob", "claimJob", "finalizeJob"];
  const missing = required.filter((method) => typeof store?.[method] !== "function");
  if (missing.length) throw new TypeError(`historical funding review job store required: ${missing.join(",")}`);
  if (typeof reviewCompany !== "function") throw new TypeError("historical funding review company runner required");
}

module.exports = {
  DEFAULT_BUDGET,
  DESIGN_VERSION,
  JOB_TYPE,
  PROMPT_VERSION,
  buildBatchIdentity,
  createHistoricalFundingReviewBatchService,
  restoreCheckpoint
};
