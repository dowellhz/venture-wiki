const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createRadarAutoIngestFailureService
} = require("../radar-company/financing-auto-ingest-failure-service.js");

test("retained draft scheduling preserves the reserved stage limit after configuration increases", async () => {
  const candidate = { id: "c", autoIngestDraftId: "draft", autoIngestAttempts: 2,
    autoIngestReviewRecovery: { stageAttempts: { body_repair: 1 }, stageLimits: { body_repair: 1 } } };
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_, patch) => Object.assign(candidate, patch),
    audit: { record: async () => {} }
  });
  const result = await service.scheduleCandidateAutoIngestRetry(candidate, "修复失败",
    { retainedDraftRepairMaxAttempts: 999 }, { repairStage: "body_repair", attemptRecorded: true });
  assert.equal(result.status, "failed");
  assert.equal(result.maxAttempts, 1);
  assert.equal(candidate.autoIngestAttempts, 2);
  assert.equal(candidate.autoIngestDraftId, "draft");
  assert.equal(candidate.autoIngestNextRetryAt, "");
});

test("budget migration wait preserves historical attempts, job and visible draft", async () => {
  const candidate = { autoIngestAttempts: 1, autoIngestJobId: "job", autoIngestDraftId: "draft" };
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => Object.assign(candidate, patch), audit: { record: async () => {} }
  });
  const result = await service.handleCandidateAutoIngestFailure(candidate, "历史消耗待核对", {},
    { code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED" });
  assert.equal(result.recovery, "budget-migration");
  assert.equal(candidate.autoIngestAttempts, 1);
  assert.equal(candidate.autoIngestJobId, "job");
  assert.equal(candidate.autoIngestDraftId, "draft");
  assert.equal(candidate.autoIngestNextRetryAt, "");
  assert.equal(candidate.autoIngestDisposition, "budget-waiting");
});

test("scheduled radar retry is not reclassified from its display error text", async () => {
  const writes = [];
  const audits = [];
  const candidate = {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "retrying",
    autoIngestAttempts: 2,
    autoIngestNextRetryAt: "2026-08-01T09:00:00.000Z",
    autoIngestError: "保留草稿自动修复后仍有可重建阻断项：company_section_semantic_mismatch；将在 5 分钟后自动再次入库（2/5）。"
  };
  const state = { financingRadar: { candidates: [candidate] } };
  const service = createService({ writes, audits });

  const result = await service.finalizeNonRetryableAutoIngestFailures(state, {
    autoIngestMaxAttempts: 5
  });

  assert.equal(result, state);
  assert.equal(result.financingRadar.candidates[0].autoIngestStatus, "retrying");
  assert.equal(writes.length, 0);
  assert.equal(audits.length, 0);
});

test("retained draft retry keeps its dedicated stage budget after whole-ingest attempts are exhausted", async () => {
  const writes = [];
  const audits = [];
  const candidate = {
    id: "candidate_1",
    companyName: "大虎智源",
    autoIngestStatus: "retrying",
    autoIngestAttempts: 3,
    autoIngestDraftId: "draft_1",
    autoIngestNextRetryAt: "2026-10-01T14:00:00.000Z",
    autoIngestReviewRecovery: {
      policyVersion: "financing-structured-candidate-v4",
      status: "retry-scheduled",
      draftId: "draft_1",
      attempts: 1,
      stageAttempts: { body_repair: 1, gate_reaudit: 1 },
      stageLimits: { gate_reaudit: 2 }
    },
    autoIngestError: "保留草稿自动修复后仍有可重建阻断项；将在 30 分钟后自动修复保留草稿（1/2）。"
  };
  const state = { financingRadar: { candidates: [candidate] } };
  const service = createService({ writes, audits });

  const result = await service.finalizeNonRetryableAutoIngestFailures(state, {
    autoIngestMaxAttempts: 3
  });

  assert.equal(result, state);
  assert.equal(candidate.autoIngestStatus, "retrying");
  assert.equal(candidate.autoIngestAttempts, 3);
  assert.equal(candidate.autoIngestNextRetryAt, "2026-10-01T14:00:00.000Z");
  assert.equal(writes.length, 0);
  assert.equal(audits.length, 0);
});

test("legacy retry without structured schedule still finalizes a quality failure", async () => {
  const writes = [];
  const audits = [];
  const candidate = {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "retrying",
    autoIngestAttempts: 1,
    autoIngestNextRetryAt: "",
    autoIngestError: "资料质量门禁未通过"
  };
  const state = { financingRadar: { candidates: [candidate] } };
  const service = createService({ writes, audits });

  const result = await service.finalizeNonRetryableAutoIngestFailures(state, {
    autoIngestMaxAttempts: 5
  });

  assert.equal(result.financingRadar.candidates[0].autoIngestStatus, "failed");
  assert.equal(result.financingRadar.candidates[0].autoIngestNextRetryAt, "");
  assert.equal(writes.length, 1);
  assert.equal(audits[0].type, "financing.radar.auto_ingest.final_failure");
});

test("scheduled retry finalizes after its attempt budget is exhausted", async () => {
  const writes = [];
  const audits = [];
  const candidate = {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "retrying",
    autoIngestAttempts: 5,
    autoIngestNextRetryAt: "2026-08-01T09:00:00.000Z",
    autoIngestError: "主服务不可用，将自动重试"
  };
  const state = { financingRadar: { candidates: [candidate] } };
  const service = createService({ writes, audits });

  const result = await service.finalizeNonRetryableAutoIngestFailures(state, {
    autoIngestMaxAttempts: 5
  });

  assert.equal(result.financingRadar.candidates[0].autoIngestStatus, "failed");
  assert.equal(result.financingRadar.candidates[0].autoIngestAttempts, 5);
  assert.equal(writes.length, 1);
});

test("every scheduled retry consumes the bounded attempt budget", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (candidate, patch) => marks.push({ candidate, patch }),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });
  const candidate = {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "failed",
    autoIngestAttempts: 2
  };

  const result = await service.scheduleCandidateAutoIngestRetry(
    candidate,
    "保留草稿可重建",
    { autoIngestMaxAttempts: 5 }
  );

  assert.equal(result.status, "retrying");
  assert.equal(result.attempts, 3);
  assert.equal(marks[0].patch.autoIngestAttempts, 3);
});

test("radar retry defaults to one delayed retry before the second attempt becomes terminal", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => marks.push(patch),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });
  const candidate = { id: "candidate_default", companyName: "默认预算公司" };

  const first = await service.scheduleCandidateAutoIngestRetry(candidate, "基础设施暂不可用", {});
  const second = await service.scheduleCandidateAutoIngestRetry(
    { ...candidate, ...marks[0] },
    "基础设施仍不可用",
    {}
  );

  assert.deepEqual({ status: first.status, attempts: first.attempts, maxAttempts: first.maxAttempts }, {
    status: "retrying",
    attempts: 1,
    maxAttempts: 2
  });
  assert.match(marks[0].autoIngestError, /30 分钟后自动再次入库/);
  assert.deepEqual({ status: second.status, attempts: second.attempts, maxAttempts: second.maxAttempts }, {
    status: "failed",
    attempts: 2,
    maxAttempts: 2
  });
  assert.equal(marks[1].workflow.stage, "terminal_failed");
});

test("retained-draft recovery can atomically reschedule a terminal quality failure", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => marks.push(patch),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });
  const candidate = {
    companyName: "可恢复公司",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "quality",
    autoIngestAttempts: 2
  };

  const result = await service.scheduleCandidateAutoIngestRetry(
    candidate,
    "保留草稿可重建",
    { autoIngestMaxAttempts: 5 },
    { recoveryFromTerminal: true }
  );

  assert.equal(result.status, "retrying");
  assert.equal(result.attempts, 3);
  assert.equal(marks[0].workflow.stage, "draft_recoverable");
  assert.equal(marks[0].workflow.nextAction, "repair_retained_draft");
  assert.equal(marks[0].workflow.lastEvent, "recovery_retry_scheduled");
  assert.match(marks[0].autoIngestError, /自动修复保留草稿/);
});

test("non-retryable radar failures keep a durable final disposition", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => marks.push(patch),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });

  const result = await service.handleCandidateAutoIngestFailure(
    { companyName: "证据不足公司" },
    "入库任务完成但未自动发布公司条目",
    { autoIngestMaxAttempts: 5 }
  );

  assert.equal(result.retryable, false);
  assert.equal(marks[0].autoIngestDisposition, "final");
  assert.equal(marks[0].autoIngestFailureCategory, "quality");
  assert.equal(marks[0].workflow.stage, "terminal_failed");
});

test("incomplete generation stays failed for retained-draft recovery but remains retryable", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => marks.push(patch),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });

  const result = await service.handleCandidateAutoIngestFailure(
    { companyName: "超时公司", autoIngestJobId: "job_1" },
    "公司生成不完整：模型请求超时 1 次",
    { autoIngestMaxAttempts: 5 },
    {
      deferToRetainedDraftRecovery: true,
      classification: { retryable: true, category: "generation-incomplete" }
    }
  );

  assert.equal(result.retryable, true);
  assert.equal(result.recovery, "retained-draft");
  assert.equal(marks[0].autoIngestStatus, "failed");
  assert.equal(marks[0].autoIngestDisposition, "recoverable-draft");
  assert.equal(marks[0].workflow.stage, "draft_recoverable");
  assert.equal(Object.hasOwn(marks[0], "autoIngestJobId"), false);
});

test("identity conflicts enter explicit manual review without becoming terminal failures", async () => {
  const marks = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => marks.push(patch),
    writeRadarState: async () => {},
    audit: { record: async () => {} }
  });

  const result = await service.handleCandidateAutoIngestFailure(
    { companyName: "同名公司" },
    "公司主体与来源证据冲突",
    { autoIngestMaxAttempts: 5 },
    {
      manualReviewRequired: true,
      classification: { retryable: false, category: "entity-conflict", manualReview: true }
    }
  );

  assert.equal(result.recovery, "manual-review");
  assert.equal(marks[0].autoIngestDisposition, "manual-review");
  assert.equal(marks[0].workflow.stage, "manual_review");
  assert.equal(marks[0].workflow.outcome, "blocked");
});

function createService({ writes, audits }) {
  return createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (candidate, patch) => { writes.push({ candidate, patch }); return { ...candidate, ...patch }; },
    writeRadarState: async () => assert.fail("failure finalization must not replace the candidate collection"),
    audit: {
      record: async (type, detail) => audits.push({ type, detail })
    }
  });
}

test("retained draft repair uses its own stage budget without consuming whole-ingest attempts", async () => {
  const writes = [];
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (_candidate, patch) => writes.push(patch)
  });
  const candidate = { id: "c1", autoIngestAttempts: 8, autoIngestDraftId: "draft1", autoIngestReviewRecovery: {
    stageAttempts: { body_repair: 1, gate_reaudit: 0 }
  } };
  const retry = await service.scheduleCandidateAutoIngestRetry(candidate, "audit unavailable", {},
    { recoveryFromTerminal: true, repairStage: "gate_reaudit" });
  assert.equal(retry.status, "retrying");
  assert.equal(retry.attempts, 1);
  assert.equal(writes[0].autoIngestAttempts, undefined);
  const exhausted = await service.scheduleCandidateAutoIngestRetry(candidate, "body unresolved", {},
    { recoveryFromTerminal: true, repairStage: "body_repair" });
  assert.equal(exhausted.status, "failed");
  assert.equal(writes[1].autoIngestAttempts, undefined);
  assert.match(writes[1].autoIngestError, /保留草稿/);
});

test("historical failure finalization propagates a candidate conflict without aggregate fallback or success audit", async () => {
  let audits = 0;
  const candidate = { id: "old", autoIngestStatus: "retrying", autoIngestAttempts: 5 };
  const state = { financingRadar: { candidates: [candidate] } };
  const service = createRadarAutoIngestFailureService({
    markCandidateAutoIngest: async (expected, patch) => {
      assert.equal(expected, candidate);
      assert.equal(patch.autoIngestStatus, "failed");
      throw Object.assign(new Error("rebound"), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
    },
    writeRadarState: async () => assert.fail("must not overwrite rebound candidate"),
    audit: { record: async () => { audits += 1; } }
  });
  await assert.rejects(service.finalizeNonRetryableAutoIngestFailures(state), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
  assert.equal(candidate.autoIngestStatus, "retrying");
  assert.equal(audits, 0);
});
