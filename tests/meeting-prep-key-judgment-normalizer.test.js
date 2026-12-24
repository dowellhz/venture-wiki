"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeKeyJudgments } = require("../meeting-prep/meeting-prep-key-judgment-normalizer.js");

test("meeting prep judgment normalizer canonicalizes model field aliases and confidence enums", () => {
  assert.deepEqual(normalizeKeyJudgments({
    items: [{
      judgment: "技术差异化明显",
      confidence: "high",
      sourceIds: ["s1", "s1"]
    }]
  }), {
    items: [{
      text: "技术差异化明显",
      confidenceLevel: "high",
      sourceIds: ["s1"],
      inference: false
    }]
  });
});

test("meeting prep judgment normalizer merges grouped facts and inferences", () => {
  assert.deepEqual(normalizeKeyJudgments({
    facts: [{ text: "已有客户验证", confidence: 0.8 }],
    inferences: [{ claim: "规模化仍待验证", confidence: "medium" }],
    unknowns: [{ reason: "not rendered as a judgment" }]
  }), {
    items: [
      { text: "已有客户验证", confidence: 0.8, inference: false },
      { text: "规模化仍待验证", confidenceLevel: "medium", inference: true }
    ]
  });
});
