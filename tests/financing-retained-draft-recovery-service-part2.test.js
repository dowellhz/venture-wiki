/* eslint no-unused-vars: 0 -- split scenario files share one fixture module */
"use strict";

const {
  test,
  assert,
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  createFinancingRetainedDraftRecoveryService,
  isAutomaticallyRecoverableGate,
  recoveryFingerprint,
  createFixture,
  completedJob,
  failedCandidate,
  financingDraft
} = require("./helpers/financing-retained-draft-recovery-fixtures.js");

test("retained draft recovery can repair a low-score company definition draft", () => {
  assert.equal(isAutomaticallyRecoverableGate({
    fatalCategories: [],
    categories: ["company_one_line_not_definition", "thin_company_intro"],
    radarScoreBlocked: true,
    radarQualityBlocked: true
  }), true);
});

test("retained draft recovery follows the authoritative workflow when legacy status was cleared", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 48,
      status: "blocked",
      findings: [{ severity: "error", category: "radar_company_summary_not_definition" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "",
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    workflow: {
      stage: "draft_recoverable",
      outcome: "blocked",
      blockingCode: "draft_quality_blocked",
      nextAction: "repair_retained_draft"
    },
    autoIngestReviewRecovery: {
      policyVersion: "legacy-policy",
      fatalCategories: ["radar_company_summary_not_definition"]
    }
  };
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "entry_recovered" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed[0][1].entryId, "entry_recovered");
});

test("workflow retained draft recovery directly reviews a clean gate without an unnecessary repair", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 67,
      status: "review",
      findings: [{ severity: "warn", category: "company_intro_missing_products" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "",
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    workflow: {
      stage: "draft_recoverable",
      outcome: "blocked",
      blockingCode: "draft_quality_blocked",
      nextAction: "repair_retained_draft"
    }
  };
  let autoFixes = 0;
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async () => {
      autoFixes += 1;
      return { ok: true };
    },
    approval: { ok: true, entryId: "entry_clean" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(autoFixes, 0);
  assert.deepEqual(fixture.approvalCalls, [draft.id]);
});

test("workflow retained draft recovery keeps identity conflicts for manual review", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 23,
      status: "blocked",
      findings: [{ severity: "error", category: "company_identity_mismatch" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "",
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    workflow: {
      stage: "draft_recoverable",
      outcome: "blocked",
      blockingCode: "draft_quality_blocked",
      nextAction: "repair_retained_draft"
    },
    autoIngestReviewRecovery: {
      policyVersion: "legacy-policy",
      fatalCategories: ["radar_company_summary_not_definition"]
    }
  };
  let autoFixes = 0;
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async () => {
      autoFixes += 1;
      return { ok: true };
    },
    approval: { ok: true, entryId: "unsafe" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
  assert.equal(autoFixes, 0);
  assert.equal(fixture.approvalCalls.length, 0);
});

test("a new recovery policy gives an exhausted workflow draft one targeted repair attempt", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 53,
      status: "blocked",
      findings: [{ severity: "error", category: "radar_company_summary_not_definition" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "",
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    workflow: {
      stage: "draft_recoverable",
      outcome: "blocked",
      blockingCode: "draft_quality_blocked",
      nextAction: "repair_retained_draft"
    },
    autoIngestReviewRecovery: {
      policyVersion: "financing-structured-candidate-v3",
      fingerprint: recoveryFingerprint(draft),
      status: "retry-exhausted",
      draftId: draft.id,
      fatalCategories: ["radar_company_summary_not_definition"]
    }
  };
  let autoFixes = 0;
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async () => {
      autoFixes += 1;
      return { ok: true };
    },
    approval: { ok: true, entryId: "entry_recovered" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(autoFixes, 1);
});

test("retained draft recovery archives an expired candidate without auto-fix or approval", async () => {
  const draft = {
    ...financingDraft(),
    createdAt: "2026-07-01T00:00:00.000Z",
    lifecycleStatus: "已归档",
    archiveReason: "financing-publication-window-expired"
  };
  const fixture = createFixture({
    candidate: failedCandidate(),
    draft,
    approval: { ok: true, entryId: "must_not_publish" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, { draftPublicationMaxAgeDays: 7 });

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 0, archived: 1 });
  assert.equal(fixture.approvalCalls.length, 0);
  assert.equal(fixture.marks[0].patch.status, "已归档");
  assert.equal(fixture.marks[0].patch.autoIngestDisposition, "expired");
  assert.equal(fixture.audits[0].type, "financing.radar.retained_draft_recovery.expired");
});

test("retained draft recovery does not repeatedly process an archived candidate", async () => {
  const draft = {
    ...financingDraft(),
    lifecycleStatus: "已归档",
    archiveReason: "financing-publication-window-expired"
  };
  const candidate = {
    ...failedCandidate(),
    status: "已归档",
    archivedAt: "2026-07-29T00:00:00.000Z",
    archiveReason: "financing-publication-window-expired",
    autoIngestDisposition: "expired",
    workflow: {
      version: 1,
      stage: "archived",
      outcome: "archived",
      lastEvent: "archived"
    }
  };
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "must_not_publish" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
  assert.equal(fixture.marks.length, 0);
  assert.equal(fixture.audits.length, 0);
  assert.equal(fixture.approvalCalls.length, 0);
});

test("retained draft recovery never retries an identity safety conflict", () => {
  assert.equal(isAutomaticallyRecoverableGate({
    fatalCategories: ["company_identity_mismatch", "radar_company_summary_not_definition"],
    categories: ["company_identity_mismatch", "radar_company_summary_not_definition"],
    radarScoreBlocked: true
  }), false);
});

test("retained draft recovery finds the latest completed company job when legacy candidate lost job id", async () => {
  const candidate = { ...failedCandidate(), autoIngestJobId: "" };
  const draft = financingDraft();
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args),
    jobSummaries: [
      completedJob({ id: "job_old", draftId: "draft_old", completedAt: "2026-07-21T08:00:00.000Z" }),
      completedJob({ id: "job_1", draftId: draft.id, completedAt: "2026-07-22T08:00:00.000Z" })
    ]
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed[0][2], "job_1");
  assert.deepEqual(fixture.summaryReads[0], { radarOnly: true, statuses: ["completed"], limit: 500 });
});

test("retained draft recovery falls back to company jobs when a linked job was cleaned up", async () => {
  const candidate = { ...failedCandidate(), autoIngestJobId: "job_missing" };
  const draft = financingDraft();
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args),
    missingJobIds: ["job_missing"],
    jobSummaries: [completedJob({ id: "job_fallback", draftId: draft.id })]
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed[0][2], "job_fallback");
  assert.equal(fixture.summaryReads.length, 1);
});

test("retained draft recovery refreshes completed job summaries on every run", async () => {
  const draft = financingDraft();
  const firstCandidate = { ...failedCandidate(), companyName: "第一家公司", autoIngestJobId: "" };
  const secondCandidate = { ...failedCandidate(), id: "candidate_2", companyName: "第二家公司", autoIngestJobId: "" };
  let summaryReadCount = 0;
  const completed = [];
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async (jobId) => completedJob({ id: jobId, draftId: draft.id }),
      readIngestJobSummaries: async () => {
        summaryReadCount += 1;
        const companyName = summaryReadCount === 1 ? "第一家公司" : "第二家公司";
        return [{
          ...completedJob({ id: `job_${summaryReadCount}`, draftId: draft.id }),
          payload: { companyName, channel: "融资雷达" }
        }];
      }
    },
    readDraftById: async () => draft,
    readLatestCompanyDraftByTitle: async () => null,
    approveRetainedDraft: async () => ({ ok: true, entryId: "entry_1" }),
    findExistingEntry: () => null,
    markCandidateAutoIngest: async () => {},
    completeRecoveredCandidate: async (...args) => completed.push(args),
    audit: { record: async () => {} }
  });

  await service.recoverRetainedDrafts({ financingRadar: { candidates: [firstCandidate] } }, {});
  await service.recoverRetainedDrafts({ financingRadar: { candidates: [secondCandidate] } }, {});

  assert.equal(summaryReadCount, 2);
  assert.equal(completed[0][2], "job_1");
  assert.equal(completed[1][2], "job_2");
});

test("retained draft recovery asks for an unprofiled title fallback before provenance verification", async () => {
  const candidate = { ...failedCandidate(), autoIngestJobId: "" };
  const draft = { ...financingDraft(), qualityProfile: "" };
  const completed = [];
  const profileReads = [];
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async () => null,
      readIngestJobSummaries: async () => []
    },
    readDraftById: async () => null,
    readLatestCompanyDraftByTitle: async (title, profile) => {
      profileReads.push([title, profile]);
      return profile ? null : draft;
    },
    verifyRetainedDraftProvenance: async ({ draft: target }) => ({
      ok: true,
      draft: { ...target, qualityProfile: "financing_radar" }
    }),
    approveRetainedDraft: async () => ({ ok: true, entryId: "entry_1" }),
    findExistingEntry: () => null,
    markCandidateAutoIngest: async () => {},
    completeRecoveredCandidate: async (...args) => completed.push(args),
    audit: { record: async () => {} }
  });

  const result = await service.recoverRetainedDrafts({ financingRadar: { candidates: [candidate] } }, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.deepEqual(profileReads, [["测试公司", "financing_radar"], ["测试公司", ""]]);
  assert.equal(completed.length, 1);
});

test("retained draft recovery applies a retained update even when the company entry already exists", async () => {
  const candidate = failedCandidate();
  const entry = { id: "entry_existing", title: "测试公司", type: "公司", status: "已发布" };
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft: financingDraft(),
    entries: [entry],
    approval: { ok: true, entryId: "unused" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed[0][1].entryId, "unused");
  assert.deepEqual(fixture.approvalCalls, ["draft_1"]);
  assert.equal(fixture.audits[0].type, "financing.radar.retained_draft_recovery.published");
});

test("retained draft recovery reaudits warnings before scheduling a specific fatal repair", async () => {
  const candidate = failedCandidate();
  const calls = [];
  const fixture = createFixture({
    candidate,
    draft: financingDraft(),
    autoFix: async () => {
      calls.push("fix");
      return { ok: true, changed: true };
    },
    approval: {
      ok: false,
      error: "融资事实仍需重建",
      quality: {
        score: 40,
        status: "blocked",
        findings: [{ severity: "error", category: "financing_current_round_stale" }]
      }
    },
    scheduleRetry: async (...args) => calls.push(["retry", ...args])
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(calls.some((item) => item === "fix"), false);
  assert.equal(calls[0][0], "retry");
  assert.match(calls[0][2], /financing_current_round_stale/);
  assert.deepEqual(calls[0][4], {
    recoveryFromTerminal: true,
    repairStage: "body_repair",
    attemptRecorded: true
  });
  assert.equal(
    fixture.audits.some((event) => event.type === "financing.radar.retained_draft_recovery.retry_scheduled"),
    true
  );
});

test("retained draft recovery does not re-ingest an entity identity conflict", async () => {
  let retries = 0;
  const fixture = createFixture({
    candidate: failedCandidate(),
    draft: financingDraft(),
    approval: {
      ok: false,
      error: "主体不一致",
      quality: {
        score: 40,
        status: "blocked",
        findings: [{ severity: "error", category: "company_identity_mismatch" }]
      }
    },
    scheduleRetry: async () => {
      retries += 1;
    }
  });

  await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.equal(retries, 0);
});

test("retained draft recovery reopens a legacy final quality failure when its draft is repairable", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 48,
      status: "blocked",
      findings: [{ severity: "error", category: "radar_company_summary_not_definition" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "quality"
  };
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "entry_recovered" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed[0][1].entryId, "entry_recovered");
});
