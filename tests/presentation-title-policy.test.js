"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_CONTENT_TITLE_VISUAL_UNITS,
  clipPresentationTitle,
  equivalentPresentationText,
  isPresentationTitleWithinBudget,
  presentationTitleVisualUnits,
  selectConcisePresentationTitle
} = require("../report/pptx/presentation-title-policy.js");

test("presentation title policy counts CJK characters as full-width units", () => {
  assert.equal(presentationTitleVisualUnits("AI医疗"), 6);
  assert.equal(isPresentationTitleWithinBudget("医疗融资回到临床确定性"), true);
  assert.equal(isPresentationTitleWithinBudget("医疗融资回到临床确定性".repeat(3)), false);
});

test("presentation title policy prefers a grounded concise alternative before clipping", () => {
  const longTitle = "中国医疗融资以高端器械和细胞治疗为主，美国融资继续聚焦医疗人工智能";

  assert.equal(
    selectConcisePresentationTitle(longTitle, ["医疗融资结构分化", "市场观察"]),
    "医疗融资结构分化"
  );
  assert.ok(presentationTitleVisualUnits(clipPresentationTitle(longTitle)) <= MAX_CONTENT_TITLE_VISUAL_UNITS);
});

test("presentation title policy compares visible copy independent of punctuation and spacing", () => {
  assert.equal(equivalentPresentationText("资本回到临床确定性。", "资本 回到临床确定性"), true);
  assert.equal(equivalentPresentationText("资本回到临床确定性", "AI成为主线"), false);
});
