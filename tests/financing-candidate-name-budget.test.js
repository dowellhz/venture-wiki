"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingCandidateNameCorrectionService, isNameCorrectionCandidate } = require("../radar-company/financing-candidate-name-correction-service.js");

function fixture({ budgetFailure = false, releaseFailure = false } = {}) {
  const candidate = { id: "candidate", companyName: "眺月科技已经", sourceTitle: "眺月科技已经完成融资",
    autoIngestStatus: "failed", autoIngestError: "候选公司名称需要纠正", autoIngestAttempts: 1, autoIngestDraftId: "draft" };
  const calls = [];
  let budgetClaim;
  const context = { modelCallBudget: {} };
  const service = createFinancingCandidateNameCorrectionService({
    now: () => new Date("2026-09-28T00:00:00Z"),
    workCoordinator: {
      claimCandidate: async (value, purpose) => { assert.equal(purpose, "correct_name"); return { ok: true, claimed: true, durable: true,
        claim: { candidate: value, work: { version: 1 } } }; },
      checkpointCandidate: async claim => ({ ok: true, claim: { ...claim, work: { version: 2 } } }),
      releaseCandidate: async (claim, input) => {
        assert.equal(claim, budgetClaim);
        calls.push({ input });
        return releaseFailure ? { ok: false, error: "lease lost" } : { ok: true, claim: { candidate: input.candidatePatch } };
      }
    },
    prepareBudget: async claim => {
      budgetClaim = { candidate: { ...claim.candidate, autoIngestTaskId: "stable-task" }, work: { version: 3 } };
      return { ok: !budgetFailure, claim: budgetClaim, context, code: "RADAR_MODEL_BUDGET_UNAVAILABLE", error: "unavailable" };
    },
    correctCandidateName: async (_candidate, execution) => {
      assert.equal(execution.modelCallBudget, context.modelCallBudget);
      assert.deepEqual(execution.modelCallOperationBudgets.financing_candidate_name_correction, { maxCalls: 3, priorCalls: 0 });
      calls.push("model");
      return { ok: true, decision: "correct", canonicalName: "眺月科技", confidence: 0.99 };
    },
    persistCandidate: async () => assert.fail("durable release owns the only candidate write"),
    appendAuditEvent: async type => calls.push(type)
  });
  return { service, calls, state: { financingRadar: { candidates: [candidate] } } };
}

test("name correction uses its confirmed budget claim and one atomic release", async () => {
  const f = fixture();
  const next = await f.service.repairFailedCandidateNames(f.state);
  const candidate = next.financingRadar.candidates[0];
  assert.equal(candidate.companyName, "眺月科技");
  assert.equal(candidate.autoIngestTaskId, "stable-task");
  assert.equal(candidate.autoIngestAttempts, 1);
  assert.equal(candidate.candidateNameCorrection.supersededDraftId, "draft");
  assert.equal(f.calls.filter(call => call?.input).length, 1);
});

test("name budget preparation failures do not call the model or consume correction attempts", async () => {
  const f = fixture({ budgetFailure: true });
  const next = await f.service.repairFailedCandidateNames(f.state);
  const candidate = next.financingRadar.candidates[0];
  assert.equal(f.calls.includes("model"), false);
  assert.equal(candidate.candidateNameCorrection.attempts, undefined);
  assert.equal(candidate.candidateNameCorrection.budgetWait.attempts, 1);
  assert.equal(candidate.autoIngestDraftId, "draft");
  assert.equal(isNameCorrectionCandidate({ ...candidate, candidateNameCorrection: {
    ...candidate.candidateNameCorrection, budgetWait: { exhausted: true }
  } }, {}, Date.parse("2026-10-01")), false);
});

test("name correction losing its release lease cannot report or return a saved correction", async () => {
  const f = fixture({ releaseFailure: true });
  const next = await f.service.repairFailedCandidateNames(f.state);
  assert.equal(next, f.state);
  assert.equal(f.calls.includes("financing.radar.candidate_name.corrected"), false);
  assert.equal(f.calls.includes("financing.radar.candidate_name.work_failure"), true);
});
