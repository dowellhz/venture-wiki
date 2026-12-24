"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  compactFallbackText,
  mergeNumberedFallbackFragments,
  shouldJoinFallbackFragments,
  splitFallbackSentences
} = require("../report/pptx/entry-presentation-vc-fallback-text.js");

test("VC fallback text helpers compact prose at punctuation", () => {
  const compacted = compactFallbackText("第一段说明很长，第二段说明也很长，第三段作为结论。", 18);

  assert.match(compacted, /，…$/);
  assert.ok(compacted.length <= 19);
});

test("VC fallback text helpers preserve numbered insight groups", () => {
  const merged = mergeNumberedFallbackFragments([
    "1. Agent 进入生产环境，",
    "企业开始验证投入产出比。",
    "2. 推理成本继续下降。"
  ]);

  assert.deepEqual(merged, [
    "1. Agent 进入生产环境，企业开始验证投入产出比。",
    "2. 推理成本继续下降。"
  ]);
  assert.equal(shouldJoinFallbackFragments(["前半句，", "后半句。"]), true);
  assert.deepEqual(splitFallbackSentences("第一句。第二句！"), ["第一句。", "第二句！"]);
});
