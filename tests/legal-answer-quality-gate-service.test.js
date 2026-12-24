"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createLegalAnswerQualityGateService,
  normalizeReviewResult
} = require("../legal-document/legal-answer-quality-gate-service.js");

test("legal answer quality gate requests semantic legal review", async () => {
  const service = createLegalAnswerQualityGateService({
    legalModelAnswerer: {
      reviewAnswer: async ({ question, answer, contexts, instructions }) => {
        assert.match(question, /中国基金在美国投资/);
        assert.match(answer, /超过 50%/);
        assert.equal(contexts[0].citationId, "L1");
        assert.match(instructions, /不得混淆外国投资进入美国与美国主体对外投资/);
        assert.match(instructions, /强制申报或通知/);
        return {
          pass: false,
          issues: ["把持股比例直接等同于控制", "未区分管辖与强制申报"],
          answer: "## 结论\n需按交易权利和目标业务判断。[L1]",
          citations: [{ id: "L1", chunkId: "chunk_1" }]
        };
      }
    }
  });

  const result = await service.review({
    question: "中国基金在美国投资半导体生产线有什么限制？",
    answer: "持股超过 50% 就属于控制，需要申报。[L1]",
    citations: [{ id: "L1", chunkId: "chunk_1" }],
    contexts: [{ citationId: "L1", id: "chunk_1" }]
  });

  assert.equal(result.status, "revised");
  assert.equal(result.issues.length, 2);
  assert.match(result.answer, /交易权利/);
});

test("legal answer quality gate keeps original answer when reviewer fails", async () => {
  const service = createLegalAnswerQualityGateService({
    legalModelAnswerer: { reviewAnswer: async () => { throw new Error("review timeout"); } }
  });
  const result = await service.review({ answer: "原回答", citations: [{ id: "L1" }] });

  assert.equal(result.status, "failed");
  assert.equal(result.answer, "原回答");
  assert.match(result.error, /timeout/);
});

test("legal answer quality review normalization rejects empty revisions", () => {
  const result = normalizeReviewResult({ pass: false, issues: ["不完整"], answer: "" }, {
    answer: "原回答",
    citations: []
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.answer, "原回答");
});
