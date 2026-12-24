"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  buildCompanyInvestmentFieldSync
} = require("../company/company-investment-field-sync-service.js");

function classifiedCompany(overrides = {}) {
  const company = {
    id: "ant-international",
    type: "公司",
    title: "蚂蚁国际",
    summary: "跨境支付与企业金融服务平台",
    sections: { 投资领域: "金融科技 / 支付；Web3 与加密 / 钱包" },
    companyIntroData: { basicInfo: { 投资领域: "支付、钱包", 所属行业: "金融科技" } },
    ...overrides
  };
  return {
    ...company,
    directoryCategoryClassification: normalizeCompanyDirectoryClassification({
      method: "ai",
      model: "test-model",
      classifiedAt: "2026-07-21T00:00:00.000Z",
      categories: [
        { level1: "金融科技", level2: "支付", confidence: 0.98, reason: "主营跨境支付" },
        { level1: "金融科技", level2: "企业金融服务", confidence: 0.82, reason: "提供企业资金管理" }
      ]
    }, company, investmentFieldTaxonomy, { refreshSignatures: true })
  };
}

test("investment field sync uses authoritative directory categories and keeps an output-independent signature", () => {
  const company = classifiedCompany();
  const result = buildCompanyInvestmentFieldSync(company, investmentFieldTaxonomy);

  assert.equal(result.changed, true);
  assert.equal(result.fieldChanged, true);
  assert.equal(result.investmentField, "金融科技 / 支付");
  assert.equal(result.entry.sections.投资领域, result.investmentField);
  assert.equal(result.entry.companyIntroData.basicInfo.投资领域, result.investmentField);
  assert.equal(result.entry.companyIntroData.basicInfo.所属行业, result.investmentField);
  assert.equal(result.entry.directoryCategoryClassification.categories.length, 1);
  assert.equal(
    result.entry.directoryCategoryClassification.sourceSignature,
    company.directoryCategoryClassification.sourceSignature
  );
  assert.ok(buildCompanyInvestmentFieldSync(result.entry, investmentFieldTaxonomy));
  assert.equal(buildCompanyInvestmentFieldSync(result.entry, investmentFieldTaxonomy).changed, false);
  assert.equal(buildCompanyInvestmentFieldSync(result.entry, investmentFieldTaxonomy).fieldChanged, false);
});

test("investment field sync skips companies without a current authoritative classification", () => {
  assert.equal(buildCompanyInvestmentFieldSync({ type: "公司", title: "未分类公司" }, investmentFieldTaxonomy), null);
  assert.equal(buildCompanyInvestmentFieldSync({ type: "人物", title: "张三" }, investmentFieldTaxonomy), null);
});

test("investment field sync ignores persisted object key order differences", () => {
  const company = classifiedCompany({
    sections: { 投资领域: "金融科技 / 支付" },
    companyIntroData: {
      basicInfo: {
        投资领域: "金融科技 / 支付",
        所属行业: "金融科技 / 支付"
      }
    },
    formattedSections: {
      公司基本信息: {
        fields: {
          公司名称: "蚂蚁国际",
          公司阶段: "成长期",
          所属行业: "金融科技 / 支付"
        }
      }
    }
  });
  company.directoryCategoryClassification.categories = company.directoryCategoryClassification.categories
    .slice(0, 1)
    .map(({ level1, level2, confidence, reason }) => ({ level1, level2, reason, confidence }));

  const result = buildCompanyInvestmentFieldSync(company, investmentFieldTaxonomy);

  assert.equal(result.changed, false);
  assert.equal(result.fieldChanged, false);
});
