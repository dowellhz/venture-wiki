const assert = require("node:assert/strict");
const test = require("node:test");
const {
  isFinancingFieldDump
} = require("../company/quality/company-financing-field-dump.js");

test("isFinancingFieldDump detects compact financing event fields", () => {
  assert.equal(isFinancingFieldDump("公司名称：Bland AI 融资日期：2026-06-24 融资轮次：C轮 融资金额：5000万美元 投资方：Dell Technologies Capital"), true);
});

test("isFinancingFieldDump ignores natural company definitions", () => {
  assert.equal(isFinancingFieldDump("Bland AI是一家企业级对话式人工智能平台提供商，面向企业客户提供AI电话代理服务。"), false);
});
