"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildWebCorpusFrontierJobId,
  createWebCorpusFrontierReconciliationService,
  runWebCorpusFrontierJob
} = require("../crawler/web-corpus-frontier-job.js");

function candidate(overrides = {}) {
  return {
    canonicalUrl: "https://example.com/a",
    url: "https://example.com/a",
    title: "A",
    frontier: {
      attemptCount: 1,
      maxAttempts: 3,
      originTask: "research_1",
      query: "Acme CEO",
      intent: "CEO"
    },
    ...overrides
  };
}

test("web corpus frontier reconciliation claims candidates and queues stable jobs", async () => {
  const jobs = [];
  const service = createWebCorpusFrontierReconciliationService({
    corpusStore: {
      claimFrontierCandidates: async () => [candidate()],
      releaseFrontierCandidate: async () => assert.fail("must not release")
    },
    enqueuePersistedJob: async (jobId, metadata) => {
      jobs.push([jobId, metadata]);
      return { ok: true, queued: true };
    },
    id: () => "lease_1"
  });
  const result = await service.scanNextBatch();

  assert.equal(result.queued, 1);
  assert.equal(jobs[0][0], buildWebCorpusFrontierJobId(candidate()));
  assert.equal(jobs[0][1].type, "web-corpus-frontier");
  assert.equal(jobs[0][1].payload.leaseId, "lease_1");
});

test("web corpus frontier applies backpressure before claiming more candidates", async () => {
  const audits = [];
  const service = createWebCorpusFrontierReconciliationService({
    corpusStore: {
      claimFrontierCandidates: async () => assert.fail("must not claim while queue is full")
    },
    enqueuePersistedJob: async () => assert.fail("must not enqueue while queue is full"),
    readPendingJobs: async () => Array.from({ length: 2 }, (_, index) => ({ id: `job_${index}` })),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    maxPendingJobs: 2
  });

  const result = await service.scanNextBatch();

  assert.equal(result.ok, true);
  assert.equal(result.status, "backpressured");
  assert.equal(result.pending, 2);
  assert.equal(result.queued, 0);
  assert.equal(audits[0].type, "crawler.web_corpus_frontier.backpressure");
});

test("web corpus frontier limits a batch to the remaining pending capacity", async () => {
  let claimOptions = null;
  const service = createWebCorpusFrontierReconciliationService({
    corpusStore: {
      claimFrontierCandidates: async (options) => {
        claimOptions = options;
        return [];
      }
    },
    enqueuePersistedJob: async () => ({ ok: true }),
    readPendingJobs: async () => Array.from({ length: 48 }, (_, index) => ({ id: `job_${index}` })),
    batchSize: 10,
    maxPendingJobs: 50
  });

  const result = await service.scanNextBatch();

  assert.equal(result.ok, true);
  assert.equal(result.status, "idle");
  assert.equal(claimOptions.limit, 2);
});

test("web corpus frontier releases a claim when job enqueue fails", async () => {
  const released = [];
  const service = createWebCorpusFrontierReconciliationService({
    corpusStore: {
      claimFrontierCandidates: async () => [candidate()],
      releaseFrontierCandidate: async (payload) => released.push(payload)
    },
    enqueuePersistedJob: async () => ({ ok: false, error: "queue down" }),
    id: () => "lease_1",
    now: () => "2026-08-01T00:00:00.000Z"
  });
  const result = await service.scanNextBatch();
  assert.equal(result.queued, 0);
  assert.equal(released[0].leaseId, "lease_1");
  assert.equal(released[0].retryAt, "2026-08-01T00:15:00.000Z");
});

test("web corpus frontier job completes fetched content or retains retry state", async () => {
  const completions = [];
  const corpusStore = {
    completeFrontierCandidate: async (payload) => {
      completions.push(payload);
      return candidate({
        frontier: { status: payload.error ? "retryable" : "fetched", nextRetryAt: payload.retryAt }
      });
    }
  };
  const fetched = await runWebCorpusFrontierJob({
    job: { id: "job_1", payload: { canonicalUrl: "https://example.com/a", leaseId: "lease_1", attempt: 1 } },
    crawlerService: { fetchPublicPage: async () => ({ text: "有效正文" }) },
    corpusStore
  });
  const retry = await runWebCorpusFrontierJob({
    job: { id: "job_2", payload: { canonicalUrl: "https://example.com/b", leaseId: "lease_2", attempt: 2 } },
    crawlerService: { fetchPublicPage: async () => ({ error: "timeout" }) },
    corpusStore,
    now: () => "2026-08-01T00:00:00.000Z"
  });

  assert.equal(fetched.status, "fetched");
  assert.equal(completions[0].error, "");
  assert.equal(retry.status, "retryable");
  assert.equal(completions[1].retryAt, "2026-08-01T00:30:00.000Z");
});

test("web corpus frontier job completes safely when a newer lease supersedes it", async () => {
  const result = await runWebCorpusFrontierJob({
    job: {
      id: "job_stale_lease",
      payload: {
        canonicalUrl: "https://example.com/stale",
        leaseId: "lease_old",
        attempt: 2
      }
    },
    crawlerService: {
      fetchPublicPage: async () => ({ error: "timeout" })
    },
    corpusStore: {
      completeFrontierCandidate: async () => null
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "superseded");
  assert.equal(result.leaseLost, true);
  assert.equal(result.contentRetained, false);
});

test("web corpus frontier job skips network fetch when its lease is already superseded", async () => {
  let fetchCalls = 0;
  const result = await runWebCorpusFrontierJob({
    job: {
      id: "job_stale_before_fetch",
      payload: {
        canonicalUrl: "https://example.com/stale",
        leaseId: "lease_old",
        attempt: 2
      }
    },
    crawlerService: {
      fetchPublicPage: async () => {
        fetchCalls += 1;
        return { text: "不应抓取" };
      }
    },
    corpusStore: {
      isFrontierLeaseCurrent: async () => false,
      completeFrontierCandidate: async () => assert.fail("superseded lease must not be completed")
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "superseded");
  assert.equal(result.skippedFetch, true);
  assert.equal(fetchCalls, 0);
});
