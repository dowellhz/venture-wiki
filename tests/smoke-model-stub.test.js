"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("smoke model stub returns a deterministic cited QA answer", async () => {
  const { createSmokeModelResponse } = await import("../scripts/smoke-model-stub.mjs");
  const answer = parseContent(createSmokeModelResponse({
    messages: [{ role: "user", content: "问题：这个条目叫什么名字？" }]
  }));

  assert.equal(answer.status, "enough");
  assert.deepEqual(answer.queries, []);
  assert.match(answer.answer, /\[C1\]/);
  assert.deepEqual(answer.citations, [{ id: "C1" }]);
});

test("smoke model stub returns an allowed company directory classification", async () => {
  const { createSmokeModelResponse } = await import("../scripts/smoke-model-stub.mjs");
  const classification = parseContent(createSmokeModelResponse({
    messages: [
      { role: "system", content: "你负责从允许分类中判断公司的主营业务分类" },
      {
        role: "user",
        content: [
          "公司：Smoke Fixture",
          "允许分类：",
          "1. 医疗健康 / 创新药",
          "2. 其他 / 未明确领域"
        ].join("\n")
      }
    ]
  }));

  assert.deepEqual(classification.categories, [{
    level1: "其他",
    level2: "未明确领域",
    confidence: 0.99,
    reason: "Smoke Fixture 为端到端测试公司，使用允许分类中的确定性测试结果"
  }]);
  assert.deepEqual(classification.rejected, []);
  assert.equal(classification.taxonomyGap, null);
});

function parseContent(response) {
  return JSON.parse(response.choices[0].message.content);
}
