"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryPublishedCompanyQualityService
} = require("../entry/entry-published-company-quality-service.js");

test("post-merge company quality removes stale business-model text from financials", () => {
  const { finalizeMergedCompanyPublication } = createEntryPublishedCompanyQualityService();
  const result = finalizeMergedCompanyPublication({
    id: "entry_1",
    type: "公司",
    title: "瑞康光联",
    summary: "瑞康光联是一家从事光电子器件研发、生产和销售的科技企业。",
    sections: {
      公司简介: "瑞康光联是一家从事光电子器件研发、生产和销售的科技企业。",
      商业模式: "公司通过设计、生产和销售光电子器件获得收入，采用直接销售模式。",
      财务与经营数据: "公司通过设计、生产和销售光电子器件获得收入，采用直接销售模式。"
    },
    formattedSections: {},
    companyIntroData: {},
    fieldEvidence: []
  }, {
    qualityProfile: "financing_radar",
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(result.entry.sections.财务与经营数据, "");
  assert.equal(
    result.entry.sections.商业模式,
    "公司通过设计、生产和销售光电子器件获得收入，采用直接销售模式。"
  );
  assert(result.changes.some((change) => change.field === "sections.财务与经营数据"));
  assert.equal(
    result.audit.findings.some((finding) => finding.category === "company_section_semantic_mismatch"),
    false
  );
});

test("post-merge company quality removes planned revenue-model prose from financials", () => {
  const { finalizeMergedCompanyPublication } = createEntryPublishedCompanyQualityService();
  const businessModel = "计划通过向科研实验室和企业科学家提供AI平台和工具获取收入，具体定价和付费方式尚未明确。";
  const result = finalizeMergedCompanyPublication({
    id: "entry_mirendil",
    type: "公司",
    title: "Mirendil",
    summary: "Mirendil是一家构建自我加速AI研发系统的美国初创公司。",
    sections: {
      公司简介: "Mirendil是一家构建自我加速AI研发系统的美国初创公司。",
      商业模式: businessModel,
      财务与经营数据: businessModel
    },
    formattedSections: {},
    companyIntroData: {},
    fieldEvidence: []
  }, {
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(result.entry.sections.财务与经营数据, "");
  assert.equal(result.entry.sections.商业模式, businessModel);
});
