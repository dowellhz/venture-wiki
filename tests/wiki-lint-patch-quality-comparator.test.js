const test = require("node:test");
const assert = require("node:assert/strict");
const {
  comparePatchQuality,
  isPlaceholderContent,
  isSupportedBySource,
  matchesFindingTarget
} = require("../quality/wiki-lint-patch-quality-comparator.js");

test("patch quality comparator accepts sourced founder-team improvement", () => {
  const comparison = comparePatchQuality({
    operations: [{
      path: "sections.创始团队",
      before: "",
      after: "临界点创始人熊坤，2018年硕士毕业于香港科技大学机器人研究所，随后加入腾讯Robotics X实验室。",
      sourceRefs: ["https://example.com"]
    }]
  }, {
    category: "thin_ceo_profile"
  }, {
    sources: [{
      text: "临界点的核心团队由熊坤带队。熊坤2018年硕士毕业于香港科技大学机器人研究所，随后加入腾讯Robotics X实验室。"
    }]
  }, {
    sections: { 创始团队: "" }
  });

  assert.equal(comparison.improved, true);
  assert.equal(comparison.score >= 0.65, true);
  assert.equal(comparison.decision, "auto_apply_candidate");
});

test("patch quality comparator flags unsupported CEO title risk", () => {
  const comparison = comparePatchQuality({
    operations: [{
      path: "sections.CEO",
      before: "",
      after: "熊坤负责灵巧手业务。",
      sourceRefs: ["src1"]
    }]
  }, {
    category: "thin_ceo_profile"
  }, {
    sources: [{ sourceId: "src1", text: "熊坤负责灵巧手业务。" }]
  }, {
    sections: { CEO: "" }
  });

  assert.equal(comparison.improved, false);
  assert.equal(comparison.risks.includes("high:ceo-title-not-supported"), true);
});

test("patch quality comparator supports token-level evidence matching", () => {
  assert.equal(isSupportedBySource("熊坤加入腾讯Robotics X实验室。", "熊坤2018年硕士毕业，随后加入腾讯Robotics X实验室。"), true);
  assert.equal(isSupportedBySource("2026年6月", "广东宇闻科技有限公司注册设立于 2026 年 6 月。"), true);
  assert.equal(matchesFindingTarget("sections.创始团队", "thin_ceo_profile"), true);
  assert.equal(matchesFindingTarget("summary", "thin_company_intro"), true);
  assert.equal(matchesFindingTarget("sections.公司简介", "thin_company_intro"), true);
});

test("patch quality comparator treats placeholders as zero-value content", () => {
  const comparison = comparePatchQuality({
    operations: [{
      path: "sections.创始团队",
      before: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      after: "陈明为宇闻科技创始人，王博韬为管理团队成员。",
      sourceRefs: ["src1"]
    }]
  }, {
    category: "company_field_gap"
  }, {
    sources: [{ sourceId: "src1", text: "宇闻科技创始人为陈明，王博韬为其管理团队成员。" }]
  }, {
    sections: { 创始团队: "当前来源未找到相关可确认信息，需补充材料或人工核验。" }
  });

  assert.equal(isPlaceholderContent("当前来源未找到相关可确认信息，需补充材料或人工核验。"), true);
  assert.equal(comparison.operations[0].score >= 0.9, true);
  assert.equal(comparison.improved, true);
});

test("patch quality comparator gives placeholder candidates zero score", () => {
  const comparison = comparePatchQuality({
    operations: [{
      path: "sections.创始团队",
      before: "",
      after: "待补充",
      sourceRefs: ["src1"]
    }]
  }, {
    category: "company_field_gap"
  }, {
    sources: [{ sourceId: "src1", text: "待补充" }]
  });

  assert.equal(comparison.operations[0].score, 0);
  assert.equal(comparison.operations[0].improved, false);
  assert.equal(comparison.operations[0].risks.includes("high:placeholder-content"), true);
});
