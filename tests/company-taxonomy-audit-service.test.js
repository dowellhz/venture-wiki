"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyTaxonomyAuditService } = require("../company/company-taxonomy-audit-service.js");
const { getCompanyDirectoryClassificationSignature } = require("../shared/company-investment-category-matcher.js");

const taxonomy = [
  { level1: "金融科技", level2: ["支付", "财富管理"] },
  { level1: "Web3 与加密", level2: ["钱包", "RWA"] },
  { level1: "企业服务", level2: ["SaaS", "ERP", "CRM", "风控", "数据安全", "低代码", "协同办公"] },
  { level1: "其他", level2: ["未明确领域"] }
];

test("company taxonomy audit reports fallback, taxonomy pollution and governed gaps", () => {
  const fallback = {
    id: "ant",
    type: "公司",
    title: "蚂蚁国际",
    summary: "公司提供全球支付和账户服务。",
    sections: {
      投资领域: [
        "一级类目：金融科技；二级类目：支付、财富管理",
        "一级类目：Web3 与加密；二级类目：钱包、RWA",
        "一级类目：其他；二级类目：未明确领域",
        "一级类目：企业服务；二级类目：SaaS、ERP、CRM、风控、数据安全、低代码、协同办公"
      ].join("\n")
    }
  };
  const gap = {
    id: "gap",
    type: "公司",
    title: "新赛道公司",
    summary: "公司提供跨境资金管理服务。"
  };
  gap.directoryCategoryClassification = {
    method: "unclassified",
    sourceSignature: getCompanyDirectoryClassificationSignature(gap),
    categories: [{ level1: "其他", level2: "未明确领域", confidence: 0, reason: "没有合适子类" }],
    taxonomyGap: {
      level1: "金融科技",
      proposedLevel2: "跨境支付",
      confidence: 0.9,
      reason: "主营跨境资金管理"
    }
  };

  const result = createCompanyTaxonomyAuditService().audit([fallback, gap], taxonomy);
  assert.equal(result.companies, 2);
  assert.equal(result.issueCounts.missing_authoritative_classification, 1);
  assert.equal(result.issueCounts.taxonomy_listing_pollution, 1);
  assert.equal(result.issueCounts.taxonomy_gap, 1);
  assert.deepEqual(result.taxonomyGaps, [{ key: "金融科技/跨境支付", count: 1 }]);
});

test("company taxonomy audit distinguishes stale classifications", () => {
  const company = {
    id: "stale",
    type: "公司",
    title: "旧分类公司",
    summary: "主营支付服务。",
    directoryCategoryClassification: {
      method: "ai",
      sourceSignature: "v1_stale",
      categories: [{ level1: "金融科技", level2: "支付", confidence: 0.95 }]
    }
  };

  const result = createCompanyTaxonomyAuditService().audit([company], taxonomy);
  assert.equal(result.authoritative, 0);
  assert.equal(result.issueCounts.stale_or_invalid_classification, 1);
});

test("company taxonomy audit reports authoritative classifications whose investment field is out of sync", () => {
  const company = {
    id: "sync",
    type: "公司",
    title: "支付公司",
    summary: "主营支付服务。",
    sections: { 投资领域: "Web3 与加密 / 钱包" }
  };
  company.directoryCategoryClassification = {
    method: "manual",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    categories: [{ level1: "金融科技", level2: "支付", confidence: 1, reason: "主营支付" }]
  };

  const result = createCompanyTaxonomyAuditService().audit([company], taxonomy);

  assert.equal(result.authoritative, 1);
  assert.equal(result.issueCounts.investment_field_out_of_sync, 1);
});
