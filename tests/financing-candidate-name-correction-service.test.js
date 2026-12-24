"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  createFinancingCandidateNameCorrectionService,
  isNameCorrectionCandidate,
  isPendingNameVerificationCandidate
} = require("../radar-company/financing-candidate-name-correction-service.js");

test("failed candidate name correction retains spent budget and the old draft reference", async () => {
  let persistedRadar = null;
  const audits = [];
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.ok({
      decision: "correct",
      canonicalName: "眺月科技",
      confidence: 0.98,
      reason: "融资谓语污染了名称",
      modelCallWarnings: [{ code: "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED" }],
      evidence: [{ field: "sourceTitle", quote: "眺月科技已经完成天使轮融资" }]
    }),
    persistCandidate: async (candidate, patch) => {
      persistedRadar = { candidates: [{ ...candidate, ...patch }] };
      return persistedRadar.candidates[0];
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => new Date("2026-07-31T08:00:00.000Z")
  });
  const state = failedState({
    companyName: "眺月科技已经",
    autoIngestDraftId: "draft_old",
    autoIngestJobId: "job_old",
    autoIngestAttempts: 4,
    autoIngestTaskId: "stable-task",
    autoIngestNextRetryAt: "2026-07-31T09:00:00.000Z",
    autoIngestReviewRecovery: { status: "retry-scheduled" }
  });

  const next = await service.repairFailedCandidateNames(state, {});
  const candidate = next.financingRadar.candidates[0];

  assert.equal(candidate.companyName, "眺月科技");
  assert.equal(candidate.candidateNameCorrection.modelCallWarnings[0].code, "STRUCTURED_JSON_CHECKPOINT_UNCONFIRMED");
  assert.equal(candidate.originalCompanyName, "眺月科技已经");
  assert.equal(candidate.autoIngestStatus, "failed");
  assert.equal(candidate.autoIngestDisposition, "budget-waiting");
  assert.equal(candidate.autoIngestAttempts, 4);
  assert.equal(candidate.autoIngestTaskId, "stable-task");
  assert.equal(candidate.autoIngestAttemptBudget.code, "RADAR_ATTEMPT_BUDGET_EXHAUSTED");
  assert.equal(candidate.autoIngestNextRetryAt, "");
  assert.equal(candidate.autoIngestDraftId, "");
  assert.equal(candidate.candidateNameCorrection.supersededDraftId, "draft_old");
  assert.equal(persistedRadar.candidates[0].companyName, "眺月科技");
  assert.equal(audits[0].type, "financing.radar.candidate_name.corrected");
  const withinBudget = await service.repairFailedCandidateNames(state, { autoIngestMaxAttempts: 5 });
  assert.equal(withinBudget.financingRadar.candidates[0].autoIngestStatus, "");
  assert.equal(withinBudget.financingRadar.candidates[0].autoIngestAttempts, 4);
});

test("unchanged candidate name is marked verified for retained-draft recovery", async () => {
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.ok({
      decision: "unchanged",
      canonicalName: "光信科技",
      confidence: 0.96,
      reason: "材料明确支持",
      evidence: []
    }),
    persistCandidate: async () => {},
    appendAuditEvent: async () => {}
  });

  const next = await service.repairFailedCandidateNames(failedState({ companyName: "光信科技" }), {});
  assert.equal(next.financingRadar.candidates[0].candidateNameCorrection.status, "verified");
  assert.equal(next.financingRadar.candidates[0].autoIngestStatus, "failed");
});

test("name correction failures are bounded and become visible review items", async () => {
  const audits = [];
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.fail("模型不可用"),
    persistCandidate: async () => {},
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => new Date("2026-07-31T08:00:00.000Z")
  });
  const state = failedState({
    autoIngestError: "候选公司名称纠错失败",
    candidateNameCorrection: { status: "failed", attempts: 2 }
  });

  const next = await service.repairFailedCandidateNames(state, {
    autoIngestNameCorrectionMaxAttempts: 3
  });

  assert.equal(next.financingRadar.candidates[0].candidateNameCorrection.status, "needs-review");
  assert.equal(next.financingRadar.candidates[0].candidateNameCorrection.nextRetryAt, "");
  assert.equal(audits[0].type, "financing.radar.candidate_name.needs_review");
});

test("fatal fact blockers are not treated as name-correction candidates", () => {
  assert.equal(isNameCorrectionCandidate({
    autoIngestStatus: "failed",
    autoIngestReviewRecovery: { fatalCategories: ["identity"] }
  }), false);
});

test("pending candidate verifies a title mismatch before its first ingest", async () => {
  let persistedRadar = null;
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.ok({
      decision: "correct",
      canonicalName: "Gravie",
      confidence: 0.99,
      reason: "融资标题和正文支持 Gravie",
      evidence: [{ field: "sourceTitle", quote: "Gravie获得F轮融资" }]
    }),
    persistCandidate: async (candidate, patch) => {
      persistedRadar = { candidates: [{ ...candidate, ...patch }] };
      return persistedRadar.candidates[0];
    },
    appendAuditEvent: async () => {}
  });
  const state = {
    financingRadar: {
      candidates: [{
        id: "candidate_gravie",
        companyName: "Gravie2",
        sourceTitle: "Gravie获得F轮融资",
        sourceText: "Gravie是一家健康保险服务商。"
      }]
    }
  };

  const next = await service.verifyPendingCandidateNames(state, {});

  assert.equal(next.financingRadar.candidates[0].companyName, "Gravie");
  assert.equal(next.financingRadar.candidates[0].candidateNameCorrection.status, "corrected");
  assert.equal(persistedRadar.candidates[0].companyName, "Gravie");
});

test("same-name correction cannot reopen a final quality failure", async () => {
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.ok({
      decision: "correct",
      canonicalName: "Gravie2",
      confidence: 0.99,
      reason: "模型重复原名称",
      evidence: [{ field: "sourceTitle", quote: "Gravie获得F轮融资" }]
    }),
    persistCandidate: async () => {},
    appendAuditEvent: async () => {}
  });
  const state = failedState({
    companyName: "Gravie2",
    sourceTitle: "Gravie获得F轮融资",
    autoIngestDisposition: "final"
  });

  const next = await service.repairFailedCandidateNames(state, {});
  const candidate = next.financingRadar.candidates[0];

  assert.equal(candidate.companyName, "Gravie2");
  assert.equal(candidate.candidateNameCorrection.status, "verified");
  assert.equal(candidate.autoIngestStatus, "failed");
  assert.equal(candidate.autoIngestDisposition, "final");
});

test("name verification targets title mismatches but not ordinary quality failures", () => {
  assert.equal(isPendingNameVerificationCandidate({
    companyName: "Gravie2",
    sourceTitle: "Gravie获得F轮融资"
  }), true);
  assert.equal(isNameCorrectionCandidate({
    companyName: "测试公司",
    sourceTitle: "测试公司完成A轮融资",
    autoIngestStatus: "failed",
    autoIngestError: "质量门禁未通过"
  }), false);
});

function failedState(overrides = {}) {
  return {
    financingRadar: {
      candidates: [{
        id: "candidate_1",
        companyName: "测试科技已经",
        sourceTitle: "测试科技已经完成融资",
        autoIngestStatus: "failed",
        ...overrides
      }]
    }
  };
}

test("name correction conflict preserves the original decision snapshot and emits no success audit", async () => {
  const state = failedState({ companyName: "眺月科技已经" });
  const candidate = state.financingRadar.candidates[0];
  const audits = [];
  const service = createFinancingCandidateNameCorrectionService({
    correctCandidateName: async () => Result.ok({ decision: "correct", canonicalName: "眺月科技", confidence: 0.99 }),
    persistCandidate: async (expected, patch) => {
      assert.equal(expected, candidate);
      assert.equal(patch.companyName, "眺月科技");
      throw Object.assign(new Error("rebound"), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
    },
    appendAuditEvent: async event => audits.push(event)
  });
  await assert.rejects(service.repairFailedCandidateNames(state), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
  assert.equal(candidate.companyName, "眺月科技已经");
  assert.deepEqual(audits, []);
});
