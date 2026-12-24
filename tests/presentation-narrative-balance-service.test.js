"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  consolidatePresentationRiskSlides
} = require("../report/pptx/presentation-narrative-balance-service.js");

test("narrative balance consolidates data verification and risk content into one evidence-preserving page", () => {
  const slides = consolidatePresentationRiskSlides([
    { kind: "bullets", role: "implication", title: "推断一", bullets: ["继续跟踪商业化。"] },
    {
      kind: "bullets",
      role: "risk",
      title: "样本不足",
      takeaway: "单期样本不能代表长期趋势。",
      bullets: ["缺少历史基线。", "未披露金额可能低估总额。"],
      evidenceSnippets: ["样本仅覆盖本期"],
      evidenceRefs: ["S1"]
    },
    { kind: "bullets", role: "implication", title: "推断二", bullets: ["验证临床进展。"] },
    {
      kind: "thesis",
      role: "risk",
      title: "分类偏差",
      statement: "行业分类不一致。",
      support: ["跨行业比较可能失真。"],
      evidenceSnippets: ["部分事件分类口径不同"],
      evidenceRefs: ["S2"]
    }
  ]);

  assert.equal(slides.filter((slide) => slide.role === "risk").length, 1);
  assert.equal(slides.filter((slide) => slide.role === "implication").length, 2);
  const risk = slides.find((slide) => slide.role === "risk");
  assert.equal(risk.title, "数据核验与反证条件");
  assert.deepEqual(risk.bullets, [
    "缺少历史基线。",
    "未披露金额可能低估总额。",
    "行业分类不一致。",
    "跨行业比较可能失真。"
  ]);
  assert.deepEqual(risk.evidenceRefs, ["S1", "S2"]);
  assert.deepEqual(risk.evidenceSnippets, ["样本仅覆盖本期", "部分事件分类口径不同"]);
});
