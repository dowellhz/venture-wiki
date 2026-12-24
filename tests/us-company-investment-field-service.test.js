"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  projectUsCompanyInvestmentField,
  resolveUsCompanyInvestmentField
} = require("../us-company/investment-field-service.js");

function withClassification(company, categories) {
  return {
    ...company,
    directoryCategoryClassification: normalizeCompanyDirectoryClassification({
      method: "manual",
      categories
    }, company, investmentFieldTaxonomy, { refreshSignatures: true })
  };
}

test("US investment field uses only the first confirmed taxonomy child", () => {
  const company = withClassification({
    id: "us_1",
    title: "Acme",
    summary: "企业 AI 基础设施",
    sections: { 投资领域: "企业软件、云计算与人工智能" },
    formattedSections: {
      公司基本信息: {
        kind: "basicInfoData",
        fields: { 公司名称: "Acme", 公司阶段: "A轮" }
      }
    }
  }, [
    { level1: "AI 与智能化", level2: "AI Infra", confidence: 1 },
    { level1: "企业服务", level2: "企业 AI", confidence: 0.9 }
  ]);

  assert.equal(resolveUsCompanyInvestmentField(company), "AI 与智能化 / AI Infra");
  const projected = projectUsCompanyInvestmentField(company);
  assert.equal(projected.sections.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(projected.companyIntroData.basicInfo.所属行业, "AI 与智能化 / AI Infra");
  assert.equal(projected.directoryCategoryClassification.categories.length, 1);
  assert.deepEqual(projected.formattedSections["公司基本信息"].fields, {
    公司名称: "Acme",
    所属行业: "AI 与智能化 / AI Infra",
    公司阶段: "A轮"
  });
});

test("US investment field rejects stale classification and free text", () => {
  const classified = withClassification({
    id: "us_2",
    title: "Before",
    summary: "主营企业软件",
    sections: { 投资领域: "软件" }
  }, [{ level1: "企业服务", level2: "SaaS", confidence: 1 }]);
  const stale = { ...classified, summary: "主营医疗器械" };

  assert.equal(resolveUsCompanyInvestmentField(stale), "");
  assert.equal(projectUsCompanyInvestmentField(stale).sections.投资领域, "");
});

test("US compact directory projection accepts only a defined taxonomy pair", () => {
  assert.equal(resolveUsCompanyInvestmentField({
    directoryProjection: true,
    directoryInvestmentFieldText: "医疗健康 / 医疗器械"
  }), "医疗健康 / 医疗器械");
  assert.equal(resolveUsCompanyInvestmentField({
    directoryProjection: true,
    directoryInvestmentFieldText: "一级市场 / 核能"
  }), "");
});
