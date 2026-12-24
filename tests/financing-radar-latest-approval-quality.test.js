"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createRadarAutoIngestReconciler
} = require("../radar-company/financing-auto-ingest-reconciler.js");

test("radar reconciler uses the latest blocked approval quality for retained recovery", async () => {
  const candidate = {
    id: "candidate_domestic_blocked",
    companyName: "融资回退公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_domestic_blocked"
  };
  const failures = [];
  const completedJob = {
    id: "job_domestic_blocked",
    status: "completed",
    result: { ok: true, autoApproved: false, draftId: "draft_domestic_blocked" }
  };
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [completedJob],
      readIngestJob: async () => completedJob
    },
    readDraftById: async () => ({
      id: "draft_domestic_blocked",
      type: "公司",
      qualityProfile: "financing_radar",
      generationState: { status: "complete" },
      quality: { score: 76, status: "review", findings: [] }
    }),
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async () => {},
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => ({ routed: false, disposition: "domestic" })
    },
    approveRetainedDraft: async () => ({
      ok: false,
      error: "草稿存在不可绕过的质量问题，请先修复后再发布。评分 39",
      quality: {
        score: 39,
        status: "blocked",
        findings: [
          { severity: "error", category: "funding_participant_review_unresolved" },
          { severity: "error", category: "financing_round_regression" }
        ]
      }
    }),
    failureService: {
      handleCandidateAutoIngestFailure: async (...args) => {
        failures.push(args);
        return { status: "failed", retryable: true, recovery: "retained-draft" };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.match(failures[0][1], /financing_round_regression/);
  assert.equal(failures[0][3].deferToRetainedDraftRecovery, true);
  assert.equal(failures[0][3].classification.category, "quality-recoverable");
});
