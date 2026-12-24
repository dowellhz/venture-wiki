"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  compactPresentationBulletGroups,
  hasStructuredBulletGroups,
  joinPresentationBulletGroup
} = require("../report/pptx/presentation-bullet-grouping.js");

test("presentation bullet grouping keeps company paragraphs together without grouping summaries", () => {
  const companySlide = {
    bulletGroups: [
      { id: "company-1", items: ["元川微（Pre-A轮）：聚焦AI芯片，", "进入量产验证。"], continued: true },
      { id: "company-2", items: ["雨舟科技（天使轮）：聚焦视频生成，", "仍需验证商业化。"], continued: true }
    ]
  };
  const summarySlide = {
    bulletGroups: [
      { id: "summary-1", items: ["本周融资事件数量上升。"] },
      { id: "summary-2", items: ["海外融资金额显著高于国内。"], continued: true }
    ]
  };

  assert.equal(hasStructuredBulletGroups(companySlide), true);
  assert.equal(hasStructuredBulletGroups(summarySlide), false);
  assert.equal(joinPresentationBulletGroup(companySlide.bulletGroups[0]), "元川微（Pre-A轮）：聚焦AI芯片，进入量产验证。");
});

test("presentation bullet grouping compacts a long company list into complete company blocks", () => {
  const slide = {
    bulletGroups: Array.from({ length: 4 }, (_value, index) => ({
      id: `company-${index + 1}`,
      items: [`公司${index + 1}（A轮）：融资事实，`, "投资判断。"],
      continued: true
    }))
  };
  const compacted = compactPresentationBulletGroups(slide, {
    compactText: (value, maximum) => value.slice(0, maximum)
  });

  assert.equal(compacted.groups.length, 2);
  assert.equal(compacted.bullets.length, 2);
  assert.match(compacted.bullets[0], /融资事实，投资判断/);
});
