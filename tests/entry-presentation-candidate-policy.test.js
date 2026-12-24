"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  classifyEntryPresentationCandidate
} = require("../report/pptx/entry-presentation-candidate-policy.js");

test("presentation reconciliation selects published AI and medical speed reports", () => {
  const base = { type: "速递", status: "已发布", renderMode: "markdown" };
  assert.deepEqual(classifyEntryPresentationCandidate({ ...base, title: "AI 行业投融资周报" }), {
    industry: "ai", period: "weekly"
  });
  assert.deepEqual(classifyEntryPresentationCandidate({ ...base, title: "医疗行业投融资月报" }), {
    industry: "medical", period: "monthly"
  });
  assert.equal(classifyEntryPresentationCandidate({ ...base, title: "新能源行业周报" }), null);
  assert.equal(classifyEntryPresentationCandidate({ ...base, title: "AI 行业周报", status: "草稿" }), null);
});
