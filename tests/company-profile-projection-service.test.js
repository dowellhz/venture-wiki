"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("../shared-company/company-profile-section-contract.js");
const {
  US_COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");
const {
  projectCompanyProfileSections
} = require("../shared-company/company-profile-projection-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");
const {
  applyUsCompanyProfileProjection
} = require("../us-company/us-company-profile-adapter.js");

function field(value) {
  return { value, status: "weak", confidence: 0.2, sourceRefs: [], updatedAt: "" };
}

test("domestic company profile projector keeps the 16-section contract and only fills missing content", () => {
  const result = projectCompanyProfileSections({
    sourceRevision: "profile:1",
    leadership: {
      ceo: field("Alice"),
      founders: [field("Bob"), field("Carol")]
    },
    business: {
      introduction: field("投影简介"),
      positioning: field("企业 AI 平台"),
      investmentFields: ["AI", "企业软件"],
      coreBusiness: field("既有核心业务"),
      products: field("流程编排器"),
      technologyProductMoat: field("基于专有评测数据形成持续优化闭环"),
      businessModel: field("订阅制"),
      progress: field("已服务 100 家客户")
    },
    financials: { narrative: field("收入未披露") },
    assessment: {
      competitionDifferentiation: field("直接竞品为 Acme，差异在私有化交付能力"),
      risks: field("客户集中度待核验"),
      opinion: field("具备持续跟踪价值")
    }
  }, {
    公司简介: "人工确认的简介",
    公司定位: "暂无可确认信息",
    自定义栏目: "保留"
  });

  assert.deepEqual(COMPANY_PROFILE_CORE_SECTIONS.filter((section) => !(section in result.sections)), []);
  assert.equal(result.sections.公司简介, "人工确认的简介");
  assert.equal(result.sections.公司定位, "企业 AI 平台");
  assert.equal(result.sections.产品与服务, "流程编排器");
  assert.equal(result.sections.技术与产品壁垒, "基于专有评测数据形成持续优化闭环");
  assert.equal(result.sections.竞争格局与差异化, "直接竞品为 Acme，差异在私有化交付能力");
  assert.equal(result.sections.自定义栏目, "保留");
  assert.equal(result.sourceRevision, "profile:1");
  assert.ok(result.projectedFields.includes("公司定位"));
  assert.ok(!result.projectedFields.includes("公司简介"));
});

test("company profile projector does not duplicate core business into products", () => {
  const result = projectCompanyProfileSections({
    business: {
      coreBusiness: field("企业工作流平台"),
      products: field("企业工作流平台")
    }
  });

  assert.equal(result.sections.核心业务, "企业工作流平台");
  assert.equal(result.sections.产品与服务, "");
});

test("domestic and overseas adapters share the 16-section investment analysis contract", () => {
  const source = {
    title: "Acme",
    status: "published",
    companyIntroData: {
      positioning: { content: "企业软件平台。" },
      products: { content: "提供工作流产品。" }
    },
    sections: {
      竞争对手: "旧版材料点名 Example 为直接竞品。"
    }
  };
  const company = applyCompanyProfileProjection({ ...source, type: "公司" });
  const overseas = applyUsCompanyProfileProjection({ ...source, type: "US公司" });

  assert.equal(company.companyProfile.schemaVersion, 2);
  assert.equal(overseas.companyProfile.schemaVersion, 2);
  assert.equal(company.companyProfile.origin, "company");
  assert.equal(overseas.companyProfile.origin, "us_company");
  assert.equal(company.companyProfileQuality.blocking, false);
  assert.equal(overseas.companyProfileQuality.blocking, false);
  assert.equal(company.status, "published");
  assert.equal(overseas.status, "published");
  assert.equal(company.sections.竞争格局与差异化, "旧版材料点名 Example 为直接竞品。");
  assert.equal(overseas.sections.竞争格局与差异化, "旧版材料点名 Example 为直接竞品。");
  assert.ok(company.companyProfileQuality.remediationIntents.length > 0);
  assert.deepEqual(
    Object.keys(company.sections).slice(0, COMPANY_PROFILE_CORE_SECTIONS.length),
    COMPANY_PROFILE_CORE_SECTIONS
  );
  assert.deepEqual(
    Object.keys(overseas.sections).slice(0, US_COMPANY_DETAIL_CORE_SECTIONS.length),
    US_COMPANY_DETAIL_CORE_SECTIONS
  );
  assert.equal(Object.hasOwn(overseas.sections, "技术与产品壁垒"), true);
  assert.equal(Object.hasOwn(overseas.sections, "竞争格局与差异化"), true);
});

test("overseas adapter preserves the stored profile origin when the root record has none", () => {
  const overseas = applyUsCompanyProfileProjection({
    id: "us_company_radar_1",
    nameEn: "Radar Company",
    type: "US公司",
    sections: {},
    companyProfile: {
      schemaVersion: 2,
      origin: "us_company_radar"
    }
  });

  assert.equal(overseas.companyProfile.origin, "us_company_radar");
});

test("company profile adapters are idempotent for the same source revision", () => {
  const first = applyCompanyProfileProjection({
    title: "示例科技",
    type: "公司",
    updatedAt: "2026-07-25T10:00:00.000Z",
    companyIntroData: {
      positioning: { content: "企业软件平台。" },
      products: { content: "提供工作流产品。" }
    },
    sections: {}
  });
  const second = applyCompanyProfileProjection(first);

  assert.deepEqual(second, first);
});
