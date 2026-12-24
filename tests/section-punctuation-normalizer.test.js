"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  hasOrphanLeadingComma,
  stripOrphanLeadingCommas,
  findSectionsWithOrphanLeadingCommas,
  normalizeSectionMapLeadingCommas
} = require("../text/section-punctuation-normalizer.js");

test("section punctuation normalizer removes only commas at section and sentence boundaries", () => {
  const value = "，公司完成新一轮融资。 ，公司随后发布新品。\n,第二项进展。";
  const normalized = stripOrphanLeadingCommas(value);

  assert.equal(normalized, "公司完成新一轮融资。 公司随后发布新品。\n第二项进展。");
  assert.equal(hasOrphanLeadingComma(value), true);
  assert.equal(hasOrphanLeadingComma(normalized), false);
  assert.equal(stripOrphanLeadingCommas("公司表示，未来将扩大交付。"), "公司表示，未来将扩大交付。");
});

test("section punctuation normalizer reports and repairs affected section values", () => {
  const sections = {
    近期动态: "，公司宣布完成融资。",
    经营进展: "客户数量增长，公司已开始规模化交付。",
    structured: { value: "，保持非字符串值不变" }
  };

  assert.deepEqual(findSectionsWithOrphanLeadingCommas(sections), ["近期动态"]);
  assert.deepEqual(normalizeSectionMapLeadingCommas(sections), {
    近期动态: "公司宣布完成融资。",
    经营进展: "客户数量增长，公司已开始规模化交付。",
    structured: { value: "，保持非字符串值不变" }
  });
});
