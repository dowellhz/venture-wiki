"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  SEMANTIC_BACKLOG_POLICY_VERSION,
  createFinancingCandidateSemanticBacklogService,
  isSemanticWorkDue
} = require("../radar-company/financing-candidate-semantic-backlog-service.js");
const {
  createFinancingRadarCandidateWorkCoordinator
} = require("../radar-company/financing-radar-candidate-work-coordinator.js");

test("semantic backlog uses the budget-bound claim and passes its model context", async () => {
  const candidate = { id: "candidate", companyName: "示例公司", semanticNormalization: { status: "pending" } };
  const initial = { candidate, work: { version: 2 } };
  const bound = { candidate: { ...candidate, autoIngestTaskId: "stable" }, work: { version: 3 } };
  const context = { modelCallBudget: {} };
  const service = createFinancingCandidateSemanticBacklogService({
    workCoordinator: {
      claimCandidate: async () => ({ ok: true, claimed: true, durable: true, claim: initial }),
      checkpointCandidate: async () => ({ ok: true, claim: initial }),
      releaseCandidate: async (claim, input) => {
        assert.equal(claim, bound);
        assert.equal(input.candidatePatch.autoIngestTaskId, "stable");
        return { ok: true, claim: { candidate: input.candidatePatch } };
      }
    },
    prepareBudget: async claim => { assert.equal(claim, initial); return { ok: true, claim: bound, context }; },
    normalizeCandidate: async (input, _config, modelContext) => {
      assert.equal(modelContext, context);
      return { ...input, semanticNormalization: { status: "confirmed" } };
    }
  });
  const next = await service.processPendingCandidates({ financingRadar: { candidates: [candidate] } });
  assert.equal(next.financingRadar.candidates[0].semanticNormalization.status, "confirmed");
});

test("budget preparation failure keeps content attempts and stops bounded wait retries across restarts", async () => {
  let at = Date.parse("2026-09-28T00:00:00Z");
  let state = { financingRadar: { candidates: [{ id: "candidate", companyName: "示例公司", autoIngestDraftId: "draft",
    semanticNormalization: { status: "pending", attempts: 1 } }] } };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const service = createFinancingCandidateSemanticBacklogService({
      workCoordinator: createFinancingRadarCandidateWorkCoordinator(), writeRadarState: async () => {},
      prepareBudget: async claim => ({ ok: false, claim, code: "RADAR_MODEL_BUDGET_UNAVAILABLE", error: "store unavailable" }),
      normalizeCandidate: async () => assert.fail("no model call without durable budget"), now: () => new Date(at)
    });
    state = await service.processPendingCandidates(state);
    const candidate = state.financingRadar.candidates[0];
    assert.equal(candidate.semanticNormalization.attempts, 1);
    assert.equal(candidate.semanticNormalization.budgetWait.attempts, attempt);
    assert.equal(candidate.autoIngestDraftId, "draft");
    assert.equal(isSemanticWorkDue(candidate, {}, new Date(at)), false);
    at += 20 * 60000;
  }
  const candidate = state.financingRadar.candidates[0];
  assert.equal(candidate.semanticNormalization.budgetWait.exhausted, true);
  assert.equal(isSemanticWorkDue({ ...candidate, sourceText: "changed input" }, {}, new Date(at)), false);
});

test("semantic backlog drains overflow across ticks and service restarts", async () => {
  const calls = [];
  const candidates = Array.from({ length: 20 }, (_, index) => ({
    id: `candidate_${index}`,
    companyName: `公司${index}`,
    sourceTitle: `公司${index}完成融资`,
    sourceText: `公司${index}完成融资。`,
    semanticNormalization: { status: "pending", reason: "ai-budget-exhausted" }
  }));
  const deps = {
    normalizeCandidate: async (candidate) => {
      calls.push(candidate.id);
      return {
        ...candidate,
        semanticNormalization: { status: "confirmed", reason: "ai-grounded" }
      };
    },
    workCoordinator: createFinancingRadarCandidateWorkCoordinator(),
    writeRadarState: async () => {},
    now: () => new Date("2026-08-17T00:00:00.000Z")
  };
  let state = { financingRadar: { candidates } };
  const config = { aiSemanticNormalizationBacklogMaxPerRun: 8 };

  state = await createFinancingCandidateSemanticBacklogService(deps).processPendingCandidates(state, config);
  state = await createFinancingCandidateSemanticBacklogService(deps).processPendingCandidates(state, config);
  state = await createFinancingCandidateSemanticBacklogService(deps).processPendingCandidates(state, config);

  assert.equal(calls.length, 20);
  assert.equal(new Set(calls).size, 20);
  assert.equal(
    state.financingRadar.candidates.filter((candidate) => candidate.semanticNormalization.status === "confirmed").length,
    20
  );
});

test("semantic backlog stops unchanged exhausted work and resumes after input changes", async () => {
  const now = new Date("2026-08-17T00:00:00.000Z");
  const candidate = {
    companyName: "星河智能",
    sourceText: "旧材料",
    semanticNormalization: {
      status: "pending",
      attempts: 3,
      policyVersion: SEMANTIC_BACKLOG_POLICY_VERSION,
      inputFingerprint: "placeholder"
    }
  };
  const { semanticInputFingerprint } = require("../radar-company/financing-candidate-semantic-backlog-service.js");
  candidate.semanticNormalization.inputFingerprint = semanticInputFingerprint(candidate);

  assert.equal(isSemanticWorkDue(candidate, { aiSemanticNormalizationMaxAttempts: 3 }, now), false);
  assert.equal(isSemanticWorkDue({ ...candidate, sourceText: "新增材料" }, {
    aiSemanticNormalizationMaxAttempts: 3
  }, now), true);
});
