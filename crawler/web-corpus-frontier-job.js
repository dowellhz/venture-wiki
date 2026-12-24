"use strict";
const { evaluateFrontierOutcome } = require("./frontier-outcome-policy.js");

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const { WEB_CORPUS_FRONTIER_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createWebCorpusFrontierReconciliationService({
  corpusStore,
  enqueuePersistedJob,
  readPendingJobs = async () => [],
  appendAuditEvent = async () => {},
  id = defaultId,
  now = () => new Date().toISOString(),
  batchSize = 10,
  maxPendingJobs = 50,
  leaseMs = 10 * 60 * 1000
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function scanNextBatch({ actor = "Web Corpus Frontier" } = {}) {
    if (!corpusStore?.claimFrontierCandidates || typeof enqueuePersistedJob !== "function") {
      return Result.fail("Web corpus frontier dependencies unavailable", { status: "unavailable" });
    }
    const pendingJobs = await readPendingJobs();
    const pending = Array.isArray(pendingJobs) ? pendingJobs.length : 0;
    const pendingLimit = Math.max(1, Number(maxPendingJobs) || 50);
    const remainingCapacity = Math.max(0, pendingLimit - pending);
    if (!remainingCapacity) {
      await audit.record("crawler.web_corpus_frontier.backpressure", {
        actor,
        pending,
        maxPendingJobs: pendingLimit
      });
      return Result.ok({
        status: "backpressured",
        scanned: 0,
        queued: 0,
        pending,
        maxPendingJobs: pendingLimit
      });
    }
    const leaseId = id("web_corpus_lease");
    const candidates = await corpusStore.claimFrontierCandidates({
      leaseId,
      limit: Math.min(Math.max(1, Number(batchSize) || 10), remainingCapacity),
      leaseMs
    });
    if (!candidates.length) return Result.ok({ status: "idle", scanned: 0, queued: 0 });
    let queued = 0;
    let duplicates = 0;
    for (const candidate of candidates) {
      const jobId = buildWebCorpusFrontierJobId(candidate);
      const result = await enqueuePersistedJob(jobId, {
        type: WEB_CORPUS_FRONTIER_JOB_TYPE,
        payload: {
          canonicalUrl: candidate.canonicalUrl,
          url: candidate.url,
          title: candidate.title,
          leaseId,
          attempt: candidate.frontier.attemptCount,
          maxAttempts: candidate.frontier.maxAttempts,
          originTask: candidate.frontier.originTask,
          query: candidate.frontier.query,
          intent: candidate.frontier.intent,
          actor
        }
      });
      if (result?.ok === false) {
        await corpusStore.releaseFrontierCandidate({
          canonicalUrl: candidate.canonicalUrl,
          leaseId,
          error: result.error || "frontier_job_enqueue_failed",
          retryAt: nextRetryAt(candidate.frontier.attemptCount, now)
        });
        continue;
      }
      if (result?.duplicate) duplicates += 1;
      else queued += 1;
    }
    await audit.record("crawler.web_corpus_frontier.batch_queued", {
      actor,
      leaseId,
      scanned: candidates.length,
      queued,
      duplicates,
      released: candidates.length - queued - duplicates
    });
    return Result.ok({ status: "advanced", scanned: candidates.length, queued, duplicates });
  }

  return { scanNextBatch };
}

async function runWebCorpusFrontierJob({
  job = {},
  context = {},
  crawlerService,
  corpusStore,
  now = () => new Date().toISOString()
} = {}) {
  if (!crawlerService?.fetchPublicPage || !corpusStore?.completeFrontierCandidate) {
    return Result.fail("Web corpus frontier runtime unavailable", { status: "unavailable" });
  }
  const payload = job.payload || {};
  const signal = AbortSignal.any([context.signal || job.signal, AbortSignal.timeout(90000)].filter(Boolean));
  signal?.throwIfAborted();
  if (typeof corpusStore.isFrontierLeaseCurrent === "function") {
    const leaseCurrent = await corpusStore.isFrontierLeaseCurrent({
      canonicalUrl: payload.canonicalUrl,
      leaseId: payload.leaseId
    });
    if (!leaseCurrent) {
      return Result.ok({
        status: "superseded",
        leaseLost: true,
        skippedFetch: true,
        canonicalUrl: payload.canonicalUrl,
        contentRetained: false
      });
    }
  }
  const hostname = new URL(payload.url || payload.canonicalUrl).hostname;
  const domainLeaseId = `${payload.leaseId}:${job.id}`;
  if (corpusStore.claimDomainFetch && !await corpusStore.claimDomainFetch({ hostname, leaseId: domainLeaseId })) {
    await corpusStore.completeFrontierCandidate({ canonicalUrl: payload.canonicalUrl, leaseId: payload.leaseId,
      error: "domain_cooldown_or_busy", retryAt: nextRetryAt(1, now), deferred: true });
    return Result.ok({ status: "domain_cooldown", skippedFetch: true });
  }
  const startedAt = Date.parse(now());
  let fetched;
  try {
    fetched = await crawlerService.fetchPublicPage(payload.url || payload.canonicalUrl, {
      actor: payload.actor || "Web Corpus Frontier", origin: "web-corpus-frontier", jobId: job.id,
      query: payload.query, intent: payload.intent, originTask: payload.originTask, signal
    });
  } catch (error) {
    fetched = { error: error?.message || String(error), httpStatus: error?.httpStatus || error?.statusCode };
  }
  const outcome = evaluateFrontierOutcome(fetched);
  const usable = outcome.usable;
  const completed = await corpusStore.completeFrontierCandidate({
    canonicalUrl: payload.canonicalUrl, leaseId: payload.leaseId,
    error: outcome.reason, retryAt: usable ? "" : nextRetryAt(payload.attempt, now)
  });
  await corpusStore.completeDomainFetch?.({ hostname, leaseId: domainLeaseId, ...outcome,
    elapsedMs: Math.max(0, Date.parse(now()) - startedAt), error: outcome.reason });
  if (!completed) {
    return Result.ok({
      status: "superseded",
      leaseLost: true,
      canonicalUrl: payload.canonicalUrl,
      contentRetained: usable
    });
  }
  return Result.ok({
    status: usable ? "fetched" : completed.frontier.status,
    canonicalUrl: payload.canonicalUrl,
    attempt: payload.attempt,
    exhausted: completed.frontier.status === "exhausted",
    retryAt: completed.frontier.nextRetryAt
  });
}

function buildWebCorpusFrontierJobId(candidate = {}) {
  const digest = createHash("sha256").update([
    candidate.canonicalUrl,
    candidate.frontier?.attemptCount || 0
  ].join("|")).digest("hex").slice(0, 24);
  return `job_web_corpus_frontier_${digest}`;
}

function nextRetryAt(attempt = 1, now = () => new Date().toISOString()) {
  const base = Date.parse(now());
  const delayMs = Math.min(24 * 60 * 60 * 1000, Math.max(1, Number(attempt || 1)) * 15 * 60 * 1000);
  return new Date((Number.isFinite(base) ? base : Date.now()) + delayMs).toISOString();
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}`;
}

module.exports = {
  WEB_CORPUS_FRONTIER_JOB_TYPE,
  buildWebCorpusFrontierJobId,
  createWebCorpusFrontierReconciliationService,
  nextRetryAt,
  runWebCorpusFrontierJob
};
