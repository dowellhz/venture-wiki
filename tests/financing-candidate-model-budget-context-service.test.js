"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingCandidateModelBudgetContextService } = require("../radar-company/financing-candidate-model-budget-context-service.js");
const claim = { candidate: { storageKey: "candidate", autoIngestDraftId: "draft" },
  work: { candidateKey: "candidate", leaseId: "lease", version: 2 } };

test("candidate context uses confirmed identity and new claim version to open the shared budget", async () => {
  const budget = {};
  const lateModelArtifactStore = { write: async () => ({ ok: true }) };
  let boundClaim;
  const service = createFinancingCandidateModelBudgetContextService({
    store: { bindRadarCandidateModelBudgetIdentity: async (work, candidate, taskId) => {
      assert.equal(work, claim.work);
      boundClaim = { candidate: { ...candidate, autoIngestTaskId: taskId }, work: { ...work, version: 3 } };
      return { ok: true, claim: boundClaim };
    } },
    budgetSessions: { open: async ({ identity }) => {
      assert.equal(identity.kind, "candidate-work");
      assert.equal(identity.taskId, boundClaim.candidate.autoIngestTaskId);
      assert.equal(identity.version, 3);
      assert.equal(identity.leaseId, "lease");
      return { ok: true, budget, lateModelArtifactStore, outputTokenLimit: 600 };
    } }
  });
  const result = await service.prepare(claim);
  assert.equal(result.ok, true);
  assert.equal(result.claim, boundClaim);
  assert.equal(result.context.modelCallBudget, budget);
  assert.equal(result.context.lateModelArtifactStore, lateModelArtifactStore);
  assert.equal(claim.work.version, 2);
  assert.equal(result.claim.candidate.autoIngestDraftId, "draft");
});

test("candidate budget failure retains the confirmed claim for safe release and never opens after rejected binding", async () => {
  const updated = { ...claim, work: { ...claim.work, version: 3 } };
  const failedOpen = createFinancingCandidateModelBudgetContextService({
    store: { bindRadarCandidateModelBudgetIdentity: async () => ({ ok: true, claim: updated }) },
    budgetSessions: { open: async () => { throw new Error("database unavailable"); } }
  });
  assert.equal((await failedOpen.prepare(claim)).claim, updated);
  const failedBind = createFinancingCandidateModelBudgetContextService({
    store: { bindRadarCandidateModelBudgetIdentity: async () => ({ ok: false, code: "RADAR_CANDIDATE_LEASE_LOST", error: "expired" }) },
    budgetSessions: { open: async () => assert.fail("cannot open after lost ownership") }
  });
  assert.equal((await failedBind.prepare(claim)).code, "RADAR_CANDIDATE_LEASE_LOST");
  assert.equal((await createFinancingCandidateModelBudgetContextService({}).prepare(claim)).code, "RADAR_MODEL_BUDGET_UNAVAILABLE");
});
