"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-detail-entry-model.js");

test("US entry renderer only removes legacy nested intro sections", () => {
  const model = create();
  const sections = [
    ["公司简介", "Acme 提供企业服务。"],
    ["CEO", "Alice Smith"],
    ["观点", "渠道合作具有战略价值。"],
    ["商业模式", "暂无可确认信息"],
    ["行业地位", "市场领先者。"],
    ["公司介绍", "重复介绍"]
  ];

  assert.deepEqual(model.filterUsCompanySections(sections), [
    ["公司简介", "Acme 提供企业服务。"],
    ["CEO", "Alice Smith"],
    ["观点", "渠道合作具有战略价值。"],
    ["商业模式", "暂无可确认信息"],
    ["行业地位", "市场领先者。"]
  ]);
});
