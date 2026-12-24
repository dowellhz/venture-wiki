"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createRadarAutoIngestReconciler
} = require("../radar-company/financing-auto-ingest-reconciler.js");

test("post-generation approval failure uses the refreshed authoritative candidate", async () => {
  const staleCandidate = {
    id: "candidate_refresh",
    companyName: "快照刷新公司",
    sourceUrl: "https://example.com/funding",
    autoIngestStatus: "running",
    autoIngestJobId: "job_refresh",
    workflowWork: { version: 3 }
  };
  const latestCandidate = {
    ...staleCandidate,
    workflowWork: { version: 9 },
    entityRoutingReview: { status: "evaluated" }
  };
  let stateReads = 0;
  const failures = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{ id: "job_refresh", status: "completed" }],
      readIngestJob: async () => ({
        id: "job_refresh",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_refresh" }
      })
    },
    readReconciledState: async () => {
      stateReads += 1;
      return { financingRadar: { candidates: [stateReads === 1 ? staleCandidate : latestCandidate] } };
    },
    markCandidateAutoIngest: async () => {},
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => ({ routed: false, disposition: "domestic" })
    },
    approveRetainedDraft: async () => ({ ok: false, error: "质量门未通过" }),
    failureService: {
      handleCandidateAutoIngestFailure: async (candidate, reason) => {
        failures.push({ candidate, reason });
        return { status: "failed", retryable: false };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.equal(stateReads, 2);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].candidate, latestCandidate);
  assert.equal(failures[0].candidate.workflowWork.version, 9);
});

test("post-generation approval exception is finalized against the refreshed candidate", async () => {
  const staleCandidate = {
    id: "candidate_refresh_error",
    companyName: "异常刷新公司",
    sourceUrl: "https://example.com/error",
    autoIngestStatus: "running",
    autoIngestJobId: "job_refresh_error"
  };
  const latestCandidate = { ...staleCandidate, workflowWork: { version: 11 } };
  let stateReads = 0;
  const failures = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{ id: "job_refresh_error", status: "completed" }],
      readIngestJob: async () => ({
        id: "job_refresh_error",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_refresh_error" }
      })
    },
    readReconciledState: async () => ({
      financingRadar: { candidates: [++stateReads === 1 ? staleCandidate : latestCandidate] }
    }),
    markCandidateAutoIngest: async () => {},
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => ({ routed: false, disposition: "domestic" })
    },
    approveRetainedDraft: async () => { throw new Error("审批暂不可用"); },
    failureService: {
      handleCandidateAutoIngestFailure: async (candidate, reason) => {
        failures.push({ candidate, reason });
        return { status: "failed", retryable: false };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.equal(failures[0].candidate, latestCandidate);
  assert.match(failures[0].reason, /审批暂不可用/);
});

test("post-generation reconciliation skips an unchanged retained draft write before claiming routing", async () => {
  const candidate = {
    id: "candidate_existing_draft",
    companyName: "已有草稿公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_existing_draft",
    autoIngestDraftId: "draft_existing"
  };
  let markerCalls = 0;
  let routingCalls = 0;
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{ id: "job_existing_draft", status: "completed" }],
      readIngestJob: async () => ({
        id: "job_existing_draft",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_existing" }
      })
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async () => { markerCalls += 1; },
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => {
        routingCalls += 1;
        return { routed: true, disposition: "overseas" };
      }
    },
    failureService: {
      handleCandidateAutoIngestFailure: async () => assert.fail("unchanged draft should route")
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 1, failed: 0 });
  assert.equal(markerCalls, 0);
  assert.equal(routingCalls, 1);
});
