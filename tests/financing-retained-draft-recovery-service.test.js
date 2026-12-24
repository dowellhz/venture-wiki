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

test("retained draft recovery treats incomplete timed-out generation as automatically recoverable", () => {
  assert.equal(isAutomaticallyRecoverableGate({
    fatalCategories: ["company_generation_incomplete"]
  }), true);
  const draft = financingDraft();
  assert.notEqual(
    recoveryFingerprint(draft),
    recoveryFingerprint({
      ...draft,
      generationState: { status: "incomplete", timeoutFailures: 1 }
    })
  );
});

test("retained draft recovery treats a repairable company definition mismatch as recoverable", () => {
  assert.equal(isAutomaticallyRecoverableGate({
    fatalCategories: ["company_definition_entity_mismatch"]
  }), true);
});

test("retained draft recovery publishes a previously failed radar review without re-ingesting", async () => {
  const candidate = failedCandidate();
  const draft = financingDraft();
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, { serverBaseUrl: "http://127.0.0.1:1234" });

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(completed.length, 1);
  assert.equal(completed[0][0], candidate);
  assert.equal(completed[0][1].entryId, "entry_1");
  assert.equal(completed[0][2], "job_1");
  assert.equal(fixture.approvalCalls[0], draft.id);
  assert.equal(fixture.marks.length, 1);
  assert.equal(fixture.marks[0].patch.autoIngestReviewRecovery.stageAttempts.gate_reaudit, 1);
  assert.equal(fixture.audits[0].type, "financing.radar.retained_draft_recovery.published");
});

test("retained draft recovery reopens an exhausted legacy policy and patches financing from the candidate", async () => {
  const draft = financingDraft();
  const candidate = {
    ...failedCandidate(),
    financingDate: "2026年8月13日",
    round: "首轮融资",
    sourceUrl: "https://example.com/first-round",
    sourceTitle: "测试公司完成首轮融资",
    sourceText: "测试公司完成首轮融资。",
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "retry-exhausted",
    autoIngestDraftId: "",
    autoIngestReviewRecovery: {
      policyVersion: "financing-review-44-v2",
      fingerprint: recoveryFingerprint(draft),
      status: "retry-exhausted",
      draftId: draft.id,
      fatalCategories: ["financing_radar_financing_missing"]
    }
  };
  const writes = [];
  const persistedById = new Map([[draft.id, draft]]);
  const fixture = createFixture({
    candidate,
    draft,
    readDraftById: async (draftId) => persistedById.get(draftId),
    writeDraftRecord: async (nextDraft) => {
      writes.push(nextDraft);
      persistedById.set(nextDraft.id, nextDraft);
      return { ok: true };
    },
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(writes.length, 1);
  assert.match(writes[0].sections.本轮融资, /首轮融资/);
  assert.match(writes[0].sections.融资历史, /首轮融资/);
  assert.equal(
    fixture.audits.some((event) => event.type === "financing.radar.retained_draft_recovery.structured_financing_recovered"),
    true
  );
});

test("retained draft recovery prefers the completed job draft over a stale candidate draft", async () => {
  const currentDraft = financingDraft();
  const staleDraft = { ...currentDraft, id: "draft_stale", updatedAt: "2026-07-20T08:00:00.000Z" };
  const candidate = { ...failedCandidate(), autoIngestDraftId: staleDraft.id };
  const reads = [];
  const fixture = createFixture({
    candidate,
    draft: currentDraft,
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" },
    readDraftById: async (draftId) => {
      reads.push(draftId);
      return draftId === currentDraft.id ? currentDraft : staleDraft;
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(reads[0], currentDraft.id);
  assert.equal(fixture.approvalCalls[0], currentDraft.id);
});

test("retained draft recovery finds an exact-title radar draft after its completed job was cleaned up", async () => {
  const candidate = { ...failedCandidate(), autoIngestJobId: "" };
  const draft = financingDraft();
  const completed = [];
  const fixture = createFixture({
    candidate,
    draft,
    latestDraft: draft,
    approval: { ok: true, entryId: "entry_1", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(fixture.latestDraftReads.length, 1);
  assert.deepEqual(fixture.latestDraftReads[0], ["测试公司", "financing_radar"]);
  assert.equal(completed[0][2], "");
});

test("retained draft recovery records a fatal gate once per policy and draft fingerprint", async () => {
  const candidate = failedCandidate();
  const draft = financingDraft();
  const fixture = createFixture({
    candidate,
    draft,
    approval: {
      ok: false,
      error: "草稿存在不可绕过的质量问题",
      quality: {
        score: 66,
        status: "blocked",
        findings: [{ severity: "error", category: "company_section_semantic_mismatch" }]
      }
    }
  });

  const first = await fixture.service.recoverRetainedDrafts(fixture.state, {});
  assert.deepEqual(first, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.status, "fatal-blocked");
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.stageLimits.gate_reaudit, 2);
  assert.deepEqual(fixture.marks.at(-1).patch.autoIngestReviewRecovery.fatalCategories, ["company_section_semantic_mismatch"]);
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.policyVersion, FINANCING_REVIEW_RECOVERY_POLICY_VERSION);

  candidate.autoIngestReviewRecovery = fixture.marks.at(-1).patch.autoIngestReviewRecovery;
  const second = await fixture.service.recoverRetainedDrafts(fixture.state, {});
  assert.deepEqual(second, { attempted: 0, published: 0, blocked: 0 });

  draft.updatedAt = "2026-07-22T10:00:00.000Z";
  const third = await fixture.service.recoverRetainedDrafts(fixture.state, { retainedDraftRepairMaxAttempts: 999 });
  assert.deepEqual(third, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.stageLimits.gate_reaudit, 2);
  assert.notEqual(fixture.marks.at(-1).patch.autoIngestReviewRecovery.fingerprint, candidate.autoIngestReviewRecovery.fingerprint);
});

test("retained draft recovery refreshes candidate ownership after blocked approval", async () => {
  const candidate = failedCandidate();
  const draft = financingDraft();
  const currentCandidate = {
    ...candidate,
    workflowWork: { leaseId: "", version: 7, status: "completed" }
  };
  const persisted = [];
  const audits = [];
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async () => completedJob({ draftId: draft.id }),
      readIngestJobSummaries: async () => []
    },
    readDraftById: async () => draft,
    readLatestCompanyDraftByTitle: async () => null,
    readReconciledState: async () => ({ financingRadar: { candidates: [currentCandidate] } }),
    approveRetainedDraft: async () => ({
      ok: false,
      error: "草稿存在不可绕过的质量问题",
      quality: {
        score: 41,
        status: "blocked",
        findings: [{ severity: "error", category: "company_one_line_not_definition" }]
      }
    }),
    findExistingEntry: () => null,
    markCandidateAutoIngest: async (target, patch) => {
      assert.equal(target.workflowWork?.version, persisted.length ? 7 : undefined);
      const updated = { ...target, ...patch };
      persisted.push(updated);
      Object.assign(currentCandidate, updated);
      return updated;
    },
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    now: () => "2026-07-22T09:00:00.000Z"
  });

  const result = await service.recoverRetainedDrafts({
    entries: [],
    financingRadar: { candidates: [candidate] }
  }, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 }, JSON.stringify(audits));
  assert.equal(persisted.at(-1).workflowWork.version, 7);
  assert.equal(persisted.at(-1).autoIngestReviewRecovery.status, "blocked");
});

test("retained draft recovery resumes an interrupted running gate from the current draft gate", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 41,
      status: "blocked",
      findings: [{ severity: "error", category: "company_one_line_not_definition" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestDraftId: draft.id,
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "repair-running",
      draftId: draft.id,
      repairPlan: {
        version: 1,
        stage: "gate_reaudit",
        nextAction: "gate_reaudit",
        requiresBodyRepair: false,
        blockers: [{ code: "company_one_line_not_definition", repairAction: "gate_reaudit" }]
      },
      stageAttempts: { gate_reaudit: 1 },
      stageLimits: { gate_reaudit: 2 }
    }
  };
  const retries = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "must_not_approve_before_retry" },
    scheduleRetry: async (...args) => {
      retries.push(args);
      return { status: "retrying", attempts: 1, maxAttempts: 2 };
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(fixture.approvalCalls.length, 0);
  assert.equal(retries.length, 1);
  assert.equal(retries[0][3].repairStage, "gate_reaudit");
  assert.equal(fixture.marks.at(-1).patch.autoIngestReviewRecovery.status, "retry-scheduled");
});

test("retained draft recovery keeps transport failures retryable", async () => {
  const fixture = createFixture({
    candidate: failedCandidate(),
    draft: financingDraft(),
    approvalError: new Error("connect ECONNREFUSED")
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 0 });
  assert.equal(fixture.marks.length, 1);
  assert.equal(fixture.marks[0].patch.autoIngestReviewRecovery.stageAttempts.gate_reaudit, 1);
  assert.equal(fixture.audits[0].type, "financing.radar.retained_draft_recovery.failure");
});

test("retained draft recovery resumes a recorded recoverable failure after legacy finalization", async () => {
  const draft = financingDraft();
  const candidate = {
    ...failedCandidate(),
    autoIngestAttempts: 2,
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "fatal-blocked",
      attemptedAt: "2026-07-22T08:30:00.000Z",
      draftId: draft.id,
      fatalCategories: ["company_section_semantic_mismatch"],
      reason: "栏目语义错位"
    }
  };
  const retries = [];
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: false },
    scheduleRetry: async (...args) => {
      retries.push(args);
      return { status: "retrying", attempts: 3, maxAttempts: 5 };
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 0, blocked: 1 });
  assert.equal(fixture.approvalCalls.length, 0);
  assert.equal(retries.length, 1);
  assert.match(retries[0][1], /company_section_semantic_mismatch/);
  assert.deepEqual(retries[0][3], {
    recoveryFromTerminal: true,
    repairStage: "body_repair",
    attemptRecorded: true
  });
  assert.equal(fixture.marks[0].patch.autoIngestReviewRecovery.status, "retry-scheduled");
  assert.equal(
    fixture.audits.some((event) => event.type === "financing.radar.retained_draft_recovery.retry_scheduled"),
    true
  );
});

test("retained draft recovery retries a due legacy schedule through the retained draft", async () => {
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
    autoIngestStatus: "retrying",
    autoIngestDisposition: "retryable",
    autoIngestDraftId: draft.id,
    autoIngestNextRetryAt: "2026-07-22T08:59:00.000Z",
    workflow: {
      version: 1,
      stage: "ready_for_ingest",
      outcome: "blocked",
      blockingCode: "retry_scheduled",
      nextAction: "retry_ingest",
      nextActionAt: "2026-07-22T08:59:00.000Z",
      updatedAt: "2026-07-22T08:54:00.000Z",
      lastEvent: "recovery_retry_scheduled"
    },
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "retry-scheduled",
      draftId: draft.id,
      fatalCategories: ["company_section_semantic_mismatch"]
    }
  };
  const completed = [];
  let autoFixes = 0;
  const fixture = createFixture({
    candidate,
    draft,
    autoFix: async () => {
      autoFixes += 1;
      return { ok: true };
    },
    approval: { ok: true, entryId: "entry_recovered", entryTitle: "测试公司" },
    completeRecoveredCandidate: async (...args) => completed.push(args)
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 1, published: 1, blocked: 0 });
  assert.equal(autoFixes, 0);
  assert.deepEqual(fixture.approvalCalls, [draft.id]);
  assert.equal(completed[0][1].entryId, "entry_recovered");
});

test("retained draft recovery leaves a scheduled retry idle until it is due", async () => {
  const draft = financingDraft();
  const candidate = {
    ...failedCandidate(),
    autoIngestStatus: "retrying",
    autoIngestDraftId: draft.id,
    autoIngestNextRetryAt: "2026-07-22T09:01:00.000Z",
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "retry-scheduled",
      draftId: draft.id,
      fatalCategories: ["company_section_semantic_mismatch"]
    }
  };
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: true, entryId: "too_early" }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
  assert.equal(fixture.approvalCalls.length, 0);
});

test("retained draft recovery does not repeatedly resume an exhausted recorded failure", async () => {
  const draft = financingDraft();
  const candidate = {
    ...failedCandidate(),
    autoIngestReviewRecovery: {
      policyVersion: FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
      fingerprint: recoveryFingerprint(draft),
      status: "retry-exhausted",
      draftId: draft.id,
      fatalCategories: ["company_section_semantic_mismatch"]
    }
  };
  let retries = 0;
  const fixture = createFixture({
    candidate,
    draft,
    approval: { ok: false },
    scheduleRetry: async () => {
      retries += 1;
    }
  });

  const result = await fixture.service.recoverRetainedDrafts(fixture.state, {});

  assert.deepEqual(result, { attempted: 0, published: 0, blocked: 0 });
  assert.equal(retries, 0);
});

test("retained draft recovery leaves a legacy final identity conflict untouched", async () => {
  const draft = {
    ...financingDraft(),
    quality: {
      score: 80,
      status: "blocked",
      findings: [{ severity: "error", category: "company_identity_mismatch" }]
    }
  };
  const candidate = {
    ...failedCandidate(),
    autoIngestJobId: "",
    autoIngestDraftId: draft.id,
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "quality"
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

test("recovery fingerprint changes with draft content", () => {
  const left = financingDraft();
  const right = { ...left, sections: { ...left.sections, 核心业务: "更新后的核心业务" } };
  assert.notEqual(recoveryFingerprint(left), recoveryFingerprint(right));
});
