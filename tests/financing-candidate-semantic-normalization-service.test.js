"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFinancingCandidateSemanticNormalizationService
} = require("../radar-company/financing-candidate-semantic-normalization-service.js");

test("semantic normalization preserves the caller execution context for injected model adapters", async () => {
  const context = { modelCallBudget: { taskId: "stable" }, modelCallOutputTokenLimit: 600 };
  let received;
  const service = createFinancingCandidateSemanticNormalizationService({
    callSemanticModel: async (_candidate, _config, executionContext) => {
      received = executionContext;
      throw new Error("unavailable");
    }
  });
  await service.normalizeCandidate({ companyName: "星河智能" }, {}, context);
  assert.equal(received.modelCallBudget, context.modelCallBudget);
  assert.equal(received.modelCallOutputTokenLimit, 600);
  assert.deepEqual(received.modelCallOperationBudgets.financing_candidate_semantic_normalization, { maxCalls: 3, priorCalls: 0 });
});

test("candidate semantic normalization service applies the AI budget and retains overflow candidates", async () => {
  const calls = [];
  const service = createFinancingCandidateSemanticNormalizationService({
    callSemanticModel: async (candidate) => {
      calls.push(candidate.companyName);
      return {
        financingSubjectConfirmed: true,
        companyName: candidate.companyName,
        companyNameEvidenceQuote: candidate.sourceTitle,
        investors: [],
        industry: "",
        confidence: 0.95
      };
    }
  });
  const candidates = ["甲公司", "乙公司"].map((companyName) => ({
    companyName,
    sourceTitle: `${companyName}完成融资`,
    sourceText: `${companyName}完成融资，金额未披露。`
  }));

  const normalized = await service.normalizeCandidates(candidates, {
    aiSemanticNormalizationEnabled: true,
    aiSemanticNormalizationMaxPerRun: 1,
    aiSemanticNormalizationMinConfidence: 0.7,
    extractionApiKey: "key",
    extractionBaseUrl: "https://model.example.com/messages"
  });

  assert.deepEqual(calls, ["甲"]);
  assert.equal(normalized[0].semanticNormalization.status, "confirmed");
  assert.equal(normalized[1].semanticNormalization.status, "pending");
  assert.equal(normalized[1].semanticNormalization.reason, "ai-budget-exhausted");
});

test("candidate semantic normalization service records model failures and clears semantic guesses", async () => {
  const audits = [];
  const service = createFinancingCandidateSemanticNormalizationService({
    callSemanticModel: async () => {
      throw new Error("timeout");
    },
    recordAudit: async (type, detail) => audits.push({ type, detail })
  });

  const [normalized] = await service.normalizeCandidates([{
    companyName: "星环聚能",
    investors: "负三角球形托卡马克",
    industry: "错误行业",
    sourceTitle: "星环聚能完成融资",
    sourceText: "星环聚能完成融资。"
  }], {
    aiSemanticNormalizationEnabled: true,
    aiSemanticNormalizationMaxPerRun: 1,
    extractionApiKey: "key",
    extractionBaseUrl: "https://model.example.com/messages"
  });

  assert.equal(normalized.investors, "");
  assert.equal(normalized.industry, "");
  assert.equal(normalized.semanticNormalization.reason, "ai-call-failed");
  assert.equal(audits[0].type, "financing.radar.ai_semantic_normalization_failure");
});
