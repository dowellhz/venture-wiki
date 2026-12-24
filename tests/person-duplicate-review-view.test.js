"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildComparisonRows, render } = require("../frontend/person-duplicate-review-view.js");

test("person duplicate review lists only fields that require a decision", () => {
  const review = {
    id: "person_left::person_right",
    reviewReason: "公司和职位不同，需要人工确认。",
    left: {
      title: "张刘",
      role: "创始人兼 CEO",
      companies: ["苏州吉天星舟空间技术有限公司"],
      summary: "不应展示的完整候选摘要 A"
    },
    right: {
      title: "张刘",
      role: "科学家",
      companies: ["瑞启深空"],
      summary: "不应展示的完整候选摘要 B"
    }
  };

  assert.deepEqual(buildComparisonRows(review), [{
    label: "关联公司",
    left: "苏州吉天星舟空间技术有限公司",
    right: "瑞启深空"
  }, {
    label: "当前身份",
    left: "创始人兼 CEO",
    right: "科学家"
  }]);

  const html = render({ review, escapeHtml: (value) => String(value || "") });
  assert.match(html, /只需处理 1 项/);
  assert.match(html, /是，同一人并合并/);
  assert.match(html, /否，保持分开/);
  assert.doesNotMatch(html, /不应展示的完整候选摘要/);
  assert.doesNotMatch(html, /置信度|发布更新|公司介绍/);
});
