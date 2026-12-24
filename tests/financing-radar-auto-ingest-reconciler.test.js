"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createRadarAutoIngestReconciler,
  describeUnpublishedIngestFailure,
  selectPreferredRetainedDraft
} = require("../radar-company/financing-auto-ingest-reconciler.js");

test("retained draft selection prefers a complete safe draft over an incomplete higher score", () => {
  const incomplete = {
    id: "draft_incomplete",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "incomplete" },
    quality: {
      score: 80,
      status: "blocked",
      findings: [{ severity: "error", category: "company_generation_incomplete" }]
    }
  };
  const complete = {
    id: "draft_complete",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "complete" },
    quality: { score: 44, status: "ready", findings: [] }
  };

  assert.equal(selectPreferredRetainedDraft(incomplete, complete).id, "draft_complete");
});

test("retained draft selection never prefers an identity-conflicted draft for its score", () => {
  const identityConflict = {
    id: "draft_conflict",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "complete" },
    quality: {
      score: 90,
      status: "blocked",
      findings: [{ severity: "error", category: "company_identity_mismatch" }]
    }
  };
  const safeIncomplete = {
    id: "draft_safe",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "incomplete" },
    quality: {
      score: 40,
      status: "blocked",
      findings: [{ severity: "error", category: "company_generation_incomplete" }]
    }
  };

  assert.equal(selectPreferredRetainedDraft(identityConflict, safeIncomplete).id, "draft_safe");
});

test("radar reconciler preserves a retained draft id before classifying an unpublished result", async () => {
  const candidate = {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_1"
  };
  const patches = [];
  const failures = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_1",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_1" }
      }],
      readIngestJob: async () => ({
        id: "job_1",
        status: "completed",
        result: {
          ok: true,
          autoApproved: false,
          draftId: "draft_1",
          companyName: "测试公司"
        }
      })
    },
    readReconciledState: async () => ({
      financingRadar: { candidates: [candidate] }
    }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    failureService: {
      handleCandidateAutoIngestFailure: async (_candidate, reason) => {
        failures.push(reason);
        return { status: "failed", retryable: false };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({
    feishuNotifyEnabled: false
  });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.deepEqual(patches[0], {
    autoIngestDraftId: "draft_1",
    autoIngestJobId: "job_1"
  });
  assert.match(failures[0], /未自动发布/);
});

test("radar reconciler stops retrying after post-generation routing archives an overseas subject", async () => {
  const candidate = {
    id: "candidate_overseas",
    companyName: "海外公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_overseas"
  };
  const patches = [];
  const failures = [];
  const routingCalls = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_overseas",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_overseas" }
      }],
      readIngestJob: async () => ({
        id: "job_overseas",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_overseas" }
      })
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async (...args) => {
        routingCalls.push(args);
        return { routed: true };
      }
    },
    failureService: {
      handleCandidateAutoIngestFailure: async (_candidate, reason) => failures.push(reason)
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 1, failed: 0 });
  assert.equal(patches[0].autoIngestDraftId, "draft_overseas");
  assert.equal(routingCalls[0][1].draftId, "draft_overseas");
  assert.equal(failures.length, 0);
});

test("radar reconciler approves a retained draft only after post-generation domestic routing", async () => {
  const candidate = {
    id: "candidate_domestic",
    companyName: "国内公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_domestic"
  };
  const patches = [];
  const approvals = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_domestic",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_domestic" }
      }],
      readIngestJob: async () => ({
        id: "job_domestic",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_domestic" }
      })
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => ({ routed: false, disposition: "domestic" })
    },
    approveRetainedDraft: async (draftId) => {
      approvals.push(draftId);
      return { ok: true, entryId: "entry_domestic", entryTitle: "国内公司" };
    },
    failureService: {
      handleCandidateAutoIngestFailure: async () => assert.fail("domestic draft should publish")
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 1, failed: 0 });
  assert.deepEqual(approvals, ["draft_domestic"]);
  assert.equal(patches.at(-1).autoIngestEntryId, "entry_domestic");
  assert.equal(patches.at(-1).workflow.stage, "published");
});

test("radar reconciler retains an unknown-location draft for automatic evidence recovery", async () => {
  const candidate = {
    id: "candidate_unknown",
    companyName: "待核验公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_unknown"
  };
  const patches = [];
  const failures = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_unknown",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_unknown" }
      }],
      readIngestJob: async () => ({
        id: "job_unknown",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_unknown" }
      })
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    postGenerationRoutingService: {
      routeRetainedDraftCandidate: async () => ({ routed: false, disposition: "unknown" })
    },
    failureService: {
      handleCandidateAutoIngestFailure: async (failedCandidate, reason, _config, options) => {
        failures.push({ failedCandidate, reason, options });
        return { status: "blocked", category: options.classification.category, recovery: "entity-evidence" };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.equal(patches[0].autoIngestDraftId, "draft_unknown");
  assert.equal(failures.length, 1);
  assert.equal(failures[0].failedCandidate, candidate);
  assert.match(failures[0].reason, /草稿已保留并等待自动补证/);
  assert.equal(failures[0].options.deferToEntityEvidence, true);
  assert.equal(failures[0].options.classification.category, "entity-routing-evidence");
});

test("radar reconciler clears stale retry metadata from an active job", async () => {
  const candidate = {
    id: "candidate_1",
    companyName: "运行公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_active",
    autoIngestNextRetryAt: "2099-01-01T00:00:00.000Z",
    autoIngestReviewRecovery: { status: "retry-scheduled" }
  };
  const patches = [];
  const audits = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async (options) => options.statuses?.includes("completed") ? [] : [{
        id: "job_active",
        status: "running"
      }]
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    failureService: { handleCandidateAutoIngestFailure: async () => ({}) },
    audit: { record: async (type, detail) => audits.push({ type, detail }) }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 0 });
  assert.equal(patches.length, 1);
  assert.equal(patches[0].autoIngestNextRetryAt, "");
  assert.equal(patches[0].autoIngestReviewRecovery, null);
  assert.equal(patches[0].workflow.stage, "generating");
  assert.equal(patches[0].workflow.lastEvent, "ingest_started");
  assert.equal(audits[0].type, "financing.radar.auto_ingest.runtime_state_cleaned");
});

test("radar reconciler projects a queued job into the candidate workflow state", async () => {
  const candidate = {
    id: "candidate_queued",
    companyName: "排队公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_queued"
  };
  const patches = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async (options) => options.statuses?.includes("completed") ? [] : [{
        id: "job_queued",
        status: "queued"
      }]
    },
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    failureService: { handleCandidateAutoIngestFailure: async () => ({}) },
    audit: { record: async () => {} }
  });

  await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.equal(patches.length, 1);
  assert.equal(patches[0].workflow.stage, "ingest_queued");
  assert.equal(patches[0].workflow.lastEvent, "ingest_queued");
});

test("radar reconciler routes incomplete generation through retained-draft recovery", async () => {
  const candidate = {
    id: "candidate_timeout",
    companyName: "超时公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_timeout"
  };
  const failures = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_timeout",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_timeout" }
      }],
      readIngestJob: async () => ({
        id: "job_timeout",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_timeout" }
      })
    },
    readDraftById: async () => ({
      id: "draft_timeout",
      generationState: { status: "incomplete", timeoutFailures: 1 }
    }),
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async () => {},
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
  assert.match(failures[0][1], /模型请求超时 1 次/);
  assert.equal(failures[0][3].deferToRetainedDraftRecovery, true);
  assert.equal(failures[0][3].classification.category, "generation-incomplete");
});

test("radar reconciler routes repairable quality drafts through retained recovery", async () => {
  const failure = await describeUnpublishedIngestFailure({
    draftId: "draft_quality",
    error: "入库任务完成但未自动发布公司条目"
  }, async () => ({
    id: "draft_quality",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "complete" },
    quality: {
      score: 48,
      status: "blocked",
      findings: [{ severity: "error", category: "radar_company_summary_not_definition" }]
    }
  }));

  assert.match(failure.reason, /可自动修复阻断项/);
  assert.equal(failure.options.deferToRetainedDraftRecovery, true);
  assert.equal(failure.options.classification.category, "quality-recoverable");
});

test("radar reconciler preserves manual handling for identity-conflicted drafts", async () => {
  const failure = await describeUnpublishedIngestFailure({
    draftId: "draft_identity",
    error: "入库任务完成但未自动发布公司条目"
  }, async () => ({
    id: "draft_identity",
    type: "公司",
    qualityProfile: "financing_radar",
    generationState: { status: "complete" },
    quality: {
      score: 80,
      status: "blocked",
      findings: [
        { severity: "error", category: "company_identity_mismatch" },
        { severity: "error", category: "radar_company_summary_not_definition" }
      ]
    }
  }));

  assert.equal(failure.options.manualReviewRequired, true);
  assert.equal(failure.options.classification.category, "entity-conflict");
  assert.match(failure.reason, /实体身份|关键证据冲突/);
});

test("radar reconciler preserves the higher-quality retained draft when a retry regresses", async () => {
  const candidate = {
    id: "candidate_regression",
    companyName: "质量回退公司",
    autoIngestStatus: "running",
    autoIngestJobId: "job_retry",
    autoIngestDraftId: "draft_score_48"
  };
  const patches = [];
  const audits = [];
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [{
        id: "job_retry",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_score_1" }
      }],
      readIngestJob: async () => ({
        id: "job_retry",
        status: "completed",
        result: { ok: true, autoApproved: false, draftId: "draft_score_1" }
      })
    },
    readDraftById: async (draftId) => ({
      id: draftId,
      type: "公司",
      qualityProfile: "financing_radar",
      generationState: {
        status: "incomplete",
        timeoutFailures: draftId === "draft_score_48" ? 3 : 4
      },
      quality: {
        score: draftId === "draft_score_48" ? 48 : 1,
        status: "blocked",
        findings: [{ severity: "error", category: "company_generation_incomplete" }]
      },
      sections: draftId === "draft_score_48" ? { CEO: "有效内容" } : {}
    }),
    readReconciledState: async () => ({ financingRadar: { candidates: [candidate] } }),
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    failureService: {
      handleCandidateAutoIngestFailure: async () => ({
        status: "failed",
        retryable: true,
        recovery: "retained-draft"
      })
    },
    audit: { record: async (type, detail) => audits.push({ type, detail }) }
  });

  const result = await reconciler.reconcileCompletedRadarIngestJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 1 });
  assert.equal(patches.length, 0);
  assert.equal(audits[0].type, "financing.radar.retained_draft.quality_preserved");
  assert.equal(audits[0].detail.preservedQualityScore, 48);
  assert.equal(audits[0].detail.rejectedQualityScore, 1);
});
