"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingCandidateSemanticNormalizationAiService
} = require("../radar-company/financing-candidate-semantic-normalization-ai-service.js");

test("semantic normalization AI uses the shared structured JSON model service", async () => {
  const requests = [];
  const service = createFinancingCandidateSemanticNormalizationAiService({
    structuredModelService: {
      generateJson: async (request) => {
        requests.push(request);
        return { ok: true, value: { financingSubjectConfirmed: true, companyName: "星河智能" } };
      }
    }
  });

  const result = await service.normalizeCandidate({
    id: "candidate_1",
    companyName: "星河智能",
    sourceTitle: "星河智能完成融资",
    sourceText: "星河智能完成融资。",
    sourceUrl: "https://example.com/news"
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.companyName, "星河智能");
  assert.equal(requests[0].operation, "financing_candidate_semantic_normalization");
  assert.deepEqual(requests[0].maxAttempts, 2);
  assert.match(requests[0].prompt, /只能输出严格 JSON 对象/);
});
