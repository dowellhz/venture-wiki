"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createFinancingCandidateNameCorrectionAiService,
  normalizeNameCorrectionDecision
} = require("../radar-company/financing-candidate-name-correction-ai-service.js");

test("candidate name correction AI accepts a grounded high-confidence correction", async () => {
  const calls = [];
  const service = createFinancingCandidateNameCorrectionAiService({
    structuredModelService: {
      generateJson: async (request) => {
        calls.push(request);
        return {
          ok: true,
          value: {
            decision: "correct",
            canonicalName: "眺月科技",
            confidence: 0.98,
            reason: "标题中公司主体止于科技",
            evidence: [{ field: "sourceTitle", quote: "眺月科技已经完成天使轮融资" }]
          }
        };
      }
    }
  });

  const result = await service.correctCandidateName({
    id: "candidate_1",
    companyName: "眺月科技已经",
    sourceTitle: "眺月科技已经完成天使轮融资"
  });

  assert.equal(result.ok, true);
  assert.equal(result.canonicalName, "眺月科技");
  assert.equal(calls[0].operation, "financing_candidate_name_correction");
  assert.equal(calls[0].usageType, "公司研究");
});

test("candidate name correction AI rejects an ungrounded correction", () => {
  const result = normalizeNameCorrectionDecision({
    decision: "correct",
    canonicalName: "猜测公司",
    confidence: 0.99,
    evidence: [{ field: "sourceTitle", quote: "材料里没有这句话" }]
  }, {
    currentName: "错误公司已经",
    sourceTitle: "错误公司已经完成融资",
    sourceText: "",
    summary: ""
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /缺少可核验原文证据/);
});

