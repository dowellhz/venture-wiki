"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  composeFallbackStoryboard,
  fallbackNarrativeRole
} = require("../report/pptx/entry-presentation-fallback-storyboard-builder.js");

test("fallback storyboard keeps ordinary content when structured data is thin", () => {
  const slides = composeFallbackStoryboard({
    cover: { kind: "cover", title: "行业周报" },
    contentSlides: [{ kind: "bullets", title: "市场概览", bullets: ["本周变化。"] }],
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset: { kind: "weekly-financing", events: [], visuals: [] },
    maximumSlides: 16
  });

  assert.deepEqual(slides.map((slide) => slide.kind), ["cover", "bullets", "sources"]);
});

test("fallback storyboard maps narrative titles to investor roles", () => {
  assert.equal(fallbackNarrativeRole({ title: "市场概览" }), "market");
  assert.equal(fallbackNarrativeRole({ title: "赛道趋势" }), "trend");
  assert.equal(fallbackNarrativeRole({ title: "投资启示" }), "implication");
  assert.equal(fallbackNarrativeRole({ title: "风险与待核验" }), "risk");
});

test("fallback storyboard keeps a single data-verification page when source sections contain multiple risks", () => {
  const slides = composeFallbackStoryboard({
    cover: { kind: "cover", title: "行业月报" },
    contentSlides: [
      { kind: "bullets", title: "样本局限", bullets: ["缺少历史基线。"] },
      { kind: "bullets", title: "风险与待核验", bullets: ["分类口径不一致。"] },
      { kind: "bullets", title: "投资启示", bullets: ["继续验证商业化。"] }
    ],
    sourceSlides: [{ kind: "sources", title: "来源说明" }],
    dataset: {},
    maximumSlides: 16
  });

  assert.equal(slides.filter((slide) => slide.role === "risk").length, 1);
  assert.deepEqual(slides.find((slide) => slide.role === "risk").bullets, [
    "缺少历史基线。",
    "分类口径不一致。"
  ]);
});
