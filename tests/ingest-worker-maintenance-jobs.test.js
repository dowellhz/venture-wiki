"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createWorkerMaintenanceJobs } = require("../scripts/ingest-worker-maintenance-jobs.js");
const { createIngestWorkerService } = require("../ingest/ingest-worker-service.js");
const { WEB_CORPUS_FRONTIER_JOB_TYPE } = require("../crawler/web-corpus-frontier-job.js");
const { KNOWLEDGE_GAP_RESEARCH_JOB_TYPE } = require("../qa/knowledge-gap-research-job.js");

test("ingest worker runs web corpus frontier fetch jobs", async () => {
  const job = {
    id: "job_web_frontier_1",
    type: WEB_CORPUS_FRONTIER_JOB_TYPE,
    status: "queued",
    payload: {
      canonicalUrl: "https://example.com/report",
      url: "https://example.com/report",
      leaseId: "lease_1",
      attempt: 1
    }
  };
  const completions = [];
  const worker = createMaintenanceWorker({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    crawlerService: { fetchPublicPage: async () => ({ text: "完整网页正文" }) },
    webPageCorpusStore: {
      completeFrontierCandidate: async (payload) => {
        completions.push(payload);
        return { frontier: { status: "fetched", nextRetryAt: "" } };
      }
    },
    now: () => "2026-08-01T00:00:00.000Z",
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({ reportProgress: () => {} });

  assert.equal(result.ok, true);
  assert.equal(result.status, "fetched");
  assert.equal(completions[0].leaseId, "lease_1");
});

test("ingest worker hard-stops a non-cooperative web corpus frontier job", async () => {
  const job = {
    id: "job_web_frontier_stuck",
    type: WEB_CORPUS_FRONTIER_JOB_TYPE,
    status: "queued",
    payload: {
      canonicalUrl: "https://example.com/stuck",
      url: "https://example.com/stuck",
      leaseId: "lease_stuck",
      attempt: 1
    }
  };
  let aborted = false;
  const progress = [];
  const lifecycle = minimalLifecycle();
  lifecycle.signalWithTimeout = (parentSignal, timeoutMs) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      aborted = true;
      controller.abort();
    }, timeoutMs);
    parentSignal?.addEventListener?.("abort", () => controller.abort(), { once: true });
    return { signal: controller.signal, clear: () => clearTimeout(timer) };
  };
  const worker = createMaintenanceWorker({
    lifecycle,
    persistentJobStore: { readJobs: async () => [job] },
    crawlerService: { fetchPublicPage: async () => new Promise(() => {}) },
    webPageCorpusStore: { completeFrontierCandidate: async () => ({ frontier: { status: "fetched" } }) },
    jobExecutionTimeoutMsByType: { [WEB_CORPUS_FRONTIER_JOB_TYPE]: 5 },
    jobExecutionHardTimeoutGraceMs: 0,
    log: () => {},
    reportError: () => {}
  });

  await assert.rejects(
    worker.createRunner(job)({ reportProgress: (event) => progress.push(event) }),
    (error) => error.code === "JOB_EXECUTION_TIMEOUT"
      && error.jobType === WEB_CORPUS_FRONTIER_JOB_TYPE
      && error.retryable === true
      && error.contentRetained === true
  );
  assert.equal(aborted, true);
  assert.equal(progress.at(-1).stage, "execution-timeout");
});

test("ingest worker runs knowledge gap research through entry regeneration", async () => {
  const job = {
    id: "job_gap_1",
    type: KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
    status: "queued",
    payload: {
      workItemId: "gap_1",
      fingerprint: "fp",
      entryId: "entry_1",
      targetFields: ["CEO"],
      automaticAttempt: 1
    }
  };
  const completions = [];
  const calls = [];
  const worker = createMaintenanceWorker({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    entryWorkflowService: {
      regenerateEntryDraft: async (message, context) => {
        calls.push({ message, context });
        return {
          ok: true,
          draftId: "draft_1",
          entryId: "entry_1",
          autoApproved: true
        };
      }
    },
    postgresWikiStore: {
      completeKnowledgeGapResearch: async (payload) => completions.push(payload)
    },
    appendAuditEvent: async () => {},
    now: () => "2026-08-01T00:00:00.000Z",
    log: () => {},
    reportError: () => {}
  });

  const context = { signal: new AbortController().signal };
  const result = await worker.createRunner(job)(context);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].context, context);
  assert.equal(calls[0].message.bypassQualityGate, false);
  assert.deepEqual(calls[0].message.targetFields, ["CEO"]);
  assert.equal(result.status, "resolved");
  assert.equal(completions[0].status, "resolved");
});

test("lazy worker retains the gap draft when regeneration awaits evidence", async () => {
  const job = {
    id: "job_gap_pending", type: KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
    payload: { workItemId: "gap_2", entryId: "entry_2" }
  };
  const completions = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: {},
    loadRuntime: async () => createWorkerMaintenanceJobs({
      entryWorkflowService: {
        regenerateEntryDraft: async () => ({ ok: true, draftId: "draft_2", autoApproved: false })
      },
      postgresWikiStore: {
        completeKnowledgeGapResearch: async payload => completions.push(payload)
      }
    })
  });
  const result = await worker.createRunner(job)({});
  assert.equal(result.contentRetained, true);
  assert.equal(result.status, "evidence_pending");
  assert.equal(completions[0].result.draftId, "draft_2");
  assert.equal(completions[0].nextAction, "await_quality_resolution");
});

function createMaintenanceWorker(options) {
  return createIngestWorkerService({ ...options, ...createWorkerMaintenanceJobs(options) });
}

function minimalLifecycle() {
  return {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    isAbortError: () => false,
    markForResume: async () => ({ ok: true }),
    resume: async () => ({ ok: true, resumed: [], staleJobs: [] }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  };
}
