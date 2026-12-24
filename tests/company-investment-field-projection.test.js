"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  projectCompanyInvestmentField
} = require("../shared-company/company-investment-field-projection.js");

test("company investment field projection keeps detail fields on one authoritative category", () => {
  const projected = projectCompanyInvestmentField({
    type: "公司",
    sections: { 投资领域: "正文自由文本" },
    companyIntroData: {
      basicInfo: {
        所属行业: "旧行业",
        fields: { 公司名称: "示例公司", 所属行业: "旧行业" }
      }
    },
    formattedSections: {
      公司基本信息: {
        fields: { 公司名称: "示例公司", 所属行业: "旧行业", 公司阶段: "A轮" }
      }
    }
  }, "AI 与智能化 / AI Infra");

  assert.equal(projected.sections.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.所属行业, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.fields.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.fields.所属行业, "AI 与智能化 / AI Infra");
  assert.deepEqual(projected.formattedSections.公司基本信息.fields, {
    公司名称: "示例公司",
    所属行业: "AI 与智能化 / AI Infra",
    公司阶段: "A轮"
  });
});

test("company investment field projection does not affect non-company entries", () => {
  const person = { type: "人物", sections: { 投资领域: "原值" } };
  assert.equal(projectCompanyInvestmentField(person, "AI 与智能化 / AI Infra"), person);
});
