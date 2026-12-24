"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeFinancingIndustry
} = require("../shared-company/financing-industry-normalizer.js");

test("financing industry normalizer maps shared finance categories deterministically", () => {
  assert.equal(normalizeFinancingIndustry("GPU inference"), "AI 基础设施");
  assert.equal(normalizeFinancingIndustry("具身机器人"), "AI / 机器人");
  assert.equal(normalizeFinancingIndustry("biopharma"), "医疗健康 / 生命科学");
  assert.equal(normalizeFinancingIndustry("CN"), "未分类");
  assert.equal(normalizeFinancingIndustry("  企业服务  "), "企业服务");
  assert.equal(normalizeFinancingIndustry("这是一个超过二十四个字符且必须被确定性截断的自定义融资行业分类名称"), "这是一个超过二十四个字符且必须被确定性截断的自定");
});
