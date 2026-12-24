"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resultToError } = require("../shared/result.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createFinancingCandidateNameCorrectionAiService } = require("../radar-company/financing-candidate-name-correction-ai-service.js");
const { createFinancingCandidateNameCorrectionService, isNameCorrectionCandidate } = require("../radar-company/financing-candidate-name-correction-service.js");
const { createFinancingCandidateSemanticNormalizationAiService } = require("../radar-company/financing-candidate-semantic-normalization-ai-service.js");
const { createFinancingCandidateSemanticNormalizationService } = require("../radar-company/financing-candidate-semantic-normalization-service.js");
const { createFinancingCandidateSemanticBacklogService, isSemanticWorkDue } = require("../radar-company/financing-candidate-semantic-backlog-service.js");

for (const kind of ["name", "semantic"]) {
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED", "MODEL_BUDGET_STORAGE_UNCERTAIN", "PROVIDER_UNAVAILABLE"]) {
    test(`${kind}: executor ${code} preserves the domain retry classification`, async () => {
      const budgetFailure = code !== "PROVIDER_UNAVAILABLE";
      let at = Date.parse("2026-09-30T00:00:00Z");
      let reserved = 0;
      const releases = [];
      const context = { modelCallBudget: {
        reserve: async () => { reserved++; return { ok: false, code, error: "reservation denied" }; },
        settle: async () => assert.fail("rejected reservation must not settle")
      } };
      const structuredModelService = createStructuredJsonModelService({
        getModelConfig: () => ({ baseUrl: "https://model.example/v1", model: "test", apiKey: "test" }),
        readRuntimeEnv: () => "", signalWithTimeout: signal => ({ signal, clear: () => {} }),
        fetchImpl: async () => assert.fail("budget denial must precede HTTP"), recordUsage: async () => {}
      });
      const nameAi = createFinancingCandidateNameCorrectionAiService({ structuredModelService });
      const semanticAi = createFinancingCandidateSemanticNormalizationAiService({ structuredModelService });
      const semantic = createFinancingCandidateSemanticNormalizationService({ callSemanticModel: async (candidate, _config, execution) => {
        const result = await semanticAi.normalizeCandidate(candidate, execution);
        if (!result.ok) throw resultToError(result);
        return result.value;
      } });
      const deps = {
        now: () => new Date(at),
        prepareBudget: async claim => ({ ok: true, claim, context }),
        workCoordinator: {
          claimCandidate: async candidate => ({ ok: true, claimed: true, durable: true, claim: { candidate } }),
          checkpointCandidate: async claim => ({ ok: true, claim }),
          releaseCandidate: async (_claim, input) => {
            releases.push(input);
            return { ok: true, claim: { candidate: input.candidatePatch } };
          }
        },
        persistCandidate: async () => assert.fail("durable release owns persistence"),
        writeRadarState: async () => assert.fail("durable release owns persistence")
      };
      let state = { financingRadar: { candidates: [{ id: "candidate", companyName: "星河智能", sourceTitle: "星河智能完成融资",
        autoIngestStatus: kind === "name" ? "failed" : "", autoIngestError: "候选公司名称需要纠正", autoIngestDraftId: "draft",
        candidateNameCorrection: { attempts: 1 }, semanticNormalization: { status: "pending", attempts: 1 }
      }] } };
      const runs = code === "MODEL_BUDGET_STORAGE_UNCERTAIN" ? 3 : 1;
      for (let attempt = 1; attempt <= runs; attempt++) {
        // Recreate the domain service every run; only persisted candidate state survives.
        state = kind === "name"
          ? await createFinancingCandidateNameCorrectionService({ ...deps, correctCandidateName: nameAi.correctCandidateName }).repairFailedCandidateNames(state)
          : await createFinancingCandidateSemanticBacklogService({ ...deps, normalizeCandidate: semantic.normalizeCandidate }).processPendingCandidates(state);
        const candidate = state.financingRadar.candidates[0];
        const record = kind === "name" ? candidate.candidateNameCorrection : candidate.semanticNormalization;
        if (!budgetFailure) {
          assert.equal(record.attempts, 2);
          assert.equal(record.budgetWait, undefined);
          assert.equal(candidate.autoIngestDraftId, "draft");
          assert.equal(releases.at(-1).outcome, kind === "name" ? "name_checked" : "semantic_retry_scheduled");
          return;
        }
        assert.equal(record.attempts, 1);
        assert.equal(record.budgetWait.attempts, attempt);
        assert.equal(record.budgetWait.code, code);
        assert.equal(record.budgetWait.error, "reservation denied");
        assert.equal(candidate.autoIngestDraftId, "draft");
        assert.equal(releases.at(-1).outcome, "model_budget_waiting");
        assert.equal(releases.at(-1).checkpoint.step, "model_budget_waiting");
        at += 7 * 3600000;
      }
      const candidate = state.financingRadar.candidates[0];
      const record = kind === "name" ? candidate.candidateNameCorrection : candidate.semanticNormalization;
      assert.equal(record.budgetWait.exhausted, true);
      assert.equal(record.nextRetryAt, "");
      const changed = { ...candidate, sourceText: "new evidence" };
      assert.equal(kind === "name" ? isNameCorrectionCandidate(changed, {}, at) : isSemanticWorkDue(changed, {}, new Date(at)), false);
      assert.equal(reserved, runs);
      assert.equal(releases.length, runs);
    });
  }
}
