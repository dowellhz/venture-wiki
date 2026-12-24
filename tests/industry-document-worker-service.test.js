"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  claimOutcome,
  createIndustryDocumentWorkerService,
  isClaimableJob,
  summarizeQueue
} = require("../industry-document/industry-document-worker-service.js");

test("industry document worker claims a legacy Momenta Base64 job and uses stable identity", async () => {
  const job = {
    id: "job_momenta",
    type: "industry-prospectus-analysis",
    status: "queued",
    startedAt: "2026-07-23T07:48:34.000Z",
    payload: {
      filename: "2026062900058_c.pdf",
      dataBase64: "legacy-pdf-base64"
    }
  };
  const workflowCalls = [];
  const health = [];
  let runnerResult = null;
  const lifecycle = {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    markForResume: async () => ({ ok: true }),
    resume: async (handlerFactory, options) => {
      assert.deepEqual(options.types, ["industry-paper-analysis", "industry-prospectus-analysis"]);
      assert.equal(options.maxResume, 1);
      const runner = handlerFactory(job);
      runnerResult = await runner({ reportProgress: () => {} });
      return { ok: true, resumed: [job.id], staleJobs: [] };
    }
  };
  const worker = createIndustryDocumentWorkerService({
    lifecycle,
    persistentJobStore: { readRunnableJobs: async () => [job] },
    loadRuntime: async () => ({
      prospectusWorkflowService: {
        resumeProspectusAnalysis: async (...args) => {
          workflowCalls.push(args);
          return { ok: true, prospectusId: args[0] };
        }
      }
    }),
    healthStore: { update: async (patch) => health.push(patch) },
    now: () => "2026-07-23T08:00:00.000Z",
    queueWarningMs: 60_000
  });

  await worker.poll();

  assert.equal(runnerResult.ok, true);
  assert.equal(workflowCalls.length, 1);
  assert.match(workflowCalls[0][0], /^prospectus_job_/u);
  assert.equal(workflowCalls[0][1].prospectusId, workflowCalls[0][0]);
  assert.equal(workflowCalls[0][1].dataBase64, "legacy-pdf-base64");
  assert.equal(health.at(-1).lastClaimedJobIds[0], "job_momenta");
});

test("industry document worker fills remaining capacity without double-counting active jobs", async () => {
  let resumeOptions = null;
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 1,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async (_factory, options) => {
        resumeOptions = options;
        return { ok: true, resumed: [] };
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "job_waiting",
        type: "industry-paper-analysis",
        status: "queued",
        payload: { url: "https://example.com/paper.pdf" }
      }]
    },
    loadRuntime: async () => ({}),
    concurrency: 2
  });

  await worker.poll();

  assert.equal(resumeOptions.maxResume, 2);
});

test("industry document worker resumes stable paper identities without treating new jobs as retries", async () => {
  const calls = [];
  const job = {
    id: "job_new_paper",
    type: "industry-paper-analysis",
    status: "queued",
    payload: { paperId: "paper_job_stable", filename: "paper.pdf" }
  };
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async (factory) => {
        await factory(job)({});
        return { ok: true, resumed: [job.id] };
      }
    },
    persistentJobStore: { readRunnableJobs: async () => [job] },
    loadRuntime: async () => ({
      paperWorkflowService: {
        resumePaperAnalysis: async (...args) => {
          calls.push(args);
          return { ok: true };
        },
        retryPaperAnalysis: async () => {
          throw new Error("worker must let the workflow decide create versus retry");
        }
      }
    })
  });

  await worker.poll();

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "paper_job_stable");
});

test("industry document worker surfaces queue read failures in health", async () => {
  const errors = [];
  const health = [];
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async () => ({ ok: true, resumed: [] })
    },
    persistentJobStore: {
      readRunnableJobs: async () => {
        throw new Error("postgres queue unavailable");
      }
    },
    loadRuntime: async () => ({}),
    healthStore: { update: async (patch) => health.push(patch) },
    reportError: (error) => errors.push(error.message),
    now: () => "2026-07-23T08:00:00.000Z"
  });

  await worker.poll();

  assert.deepEqual(errors, ["postgres queue unavailable"]);
  assert.equal(health.at(-1).status, "degraded");
  assert.equal(health.at(-1).lastPollError, "postgres queue unavailable");
});

test("industry document worker reconciles stale paper analyses on startup", async () => {
  let reconciliations = 0;
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async () => ({ ok: true, resumed: [] })
    },
    persistentJobStore: { readRunnableJobs: async () => [] },
    loadRuntime: async () => ({}),
    reconcileStalePaperAnalyses: async () => {
      reconciliations += 1;
      return { ok: true, reconciled: 2 };
    },
    healthStore: { update: async () => {} },
    setTimer: () => ({ unref() {} }),
    log: () => {}
  });

  await worker.start();

  assert.equal(reconciliations, 1);
});

test("industry document worker keeps polling when paper reconciliation fails", async () => {
  let queueReads = 0;
  const errors = [];
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async () => ({ ok: true, resumed: [] })
    },
    persistentJobStore: {
      readRunnableJobs: async () => {
        queueReads += 1;
        return [];
      }
    },
    loadRuntime: async () => ({}),
    reconcileStalePaperAnalyses: async () => {
      throw new Error("paper reconciliation unavailable");
    },
    healthStore: { update: async () => {} },
    setTimer: () => ({ unref() {} }),
    reportError: (error) => errors.push(error.message),
    log: () => {}
  });

  await worker.start();

  assert.equal(queueReads, 1);
  assert.deepEqual(errors, ["paper reconciliation unavailable"]);
});

test("industry document worker distinguishes claim failures from poll failures", async () => {
  const health = [];
  let refreshed = 0;
  const worker = createIndustryDocumentWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      markForResume: async () => ({ ok: true }),
      resume: async () => {
        throw new Error("claim version conflict");
      }
    },
    persistentJobStore: {
      readRunnableJobs: async () => [{
        id: "job_claim_error",
        type: "industry-prospectus-analysis",
        status: "queued",
        payload: { filename: "filing.pdf" }
      }]
    },
    loadRuntime: async () => ({}),
    healthStore: { update: async (patch) => health.push(patch) },
    refreshConfig: async () => { refreshed += 1; }
  });

  await worker.poll();

  assert.equal(refreshed, 1);
  assert.equal(health.at(-1).lastClaimError, "claim version conflict");
  assert.equal(health.at(-1).lastPollError, undefined);
});

test("industry document queue metrics report overdue jobs", () => {
  const metrics = summarizeQueue([
    { status: "queued", startedAt: "2026-07-23T07:58:00.000Z" },
    { status: "running", startedAt: "2026-07-23T07:30:00.000Z" }
  ], {
    nowMs: Date.parse("2026-07-23T08:00:00.000Z"),
    queueWarningMs: 60_000
  });
  assert.deepEqual(metrics, {
    queuedJobs: 1,
    claimableJobs: 2,
    activeLeasedJobs: 0,
    oldestQueueAgeMs: 120_000,
    overdueJobs: 1
  });
});

test("industry document queue health distinguishes active remote leases from claimable work", () => {
  const nowMs = Date.parse("2026-07-23T08:00:00.000Z");
  const remote = {
    status: "running",
    leaseId: "lease_remote",
    leaseExpiresAt: "2026-07-23T08:05:00.000Z"
  };
  const expired = {
    status: "running",
    leaseId: "lease_expired",
    leaseExpiresAt: "2026-07-23T07:55:00.000Z"
  };
  assert.equal(isClaimableJob(remote, nowMs), false);
  assert.equal(isClaimableJob(expired, nowMs), true);
  assert.equal(claimOutcome({ claimConflicts: ["job_1"] }), "conflict");
});
