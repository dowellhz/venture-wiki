const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildUsCompanyFieldEvidence
} = require("../us-company/profile-evidence-builder.js");
const {
  buildUsCompanyFormattedSections
} = require("../us-company/profile-formatted-sections-service.js");
const {
  buildUsCompanyIntroData,
  normalizeUsCompanyFounders,
  normalizeUsCompanyFounderProfiles
} = require("../us-company/profile-intro-data-service.js");
const {
  buildUsCompanyTimeline,
  formatStandardTime
} = require("../us-company/profile-timeline-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

test("US profile intro data service builds basic info, founders, and financing", () => {
  const company = {
    title: "Acme AI",
    ceo: "Jane Doe",
    website: "https://acme.example",
    headquartersText: "San Francisco",
    fundingRound: "Series A",
    fundingAmount: "$12M",
    investors: "Example Ventures",
    founders: ["Jane Doe (CEO)", "John Roe, co-founder"],
    founderProfiles: [{ name: "Jane Doe", role: "CEO", backgroundZh: "曾任 Example VP" }]
  };
  company.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "manual",
    categories: [{ level1: "企业服务", level2: "企业 AI", confidence: 1 }]
  }, company, investmentFieldTaxonomy, { refreshSignatures: true });

  const introData = buildUsCompanyIntroData(company, { 公司定位: "企业工作流 AI 平台", 投资领域: "AI SaaS" });

  assert.equal(introData.basicInfo.CEO, "Jane Doe");
  assert.equal(introData.basicInfo.所属行业, "企业服务 / 企业 AI");
  assert.equal(introData.positioning.content, "企业工作流 AI 平台");
  assert.equal(introData.financing.amount, "$12M");
  assert.deepEqual(normalizeUsCompanyFounders(company), ["Jane Doe", "John Roe"]);
  assert.equal(normalizeUsCompanyFounderProfiles(company, ["John Roe"])[0].backgroundZh, "曾任 Example VP");
});

test("US profile intro products prefer independent products and fall back to core business", () => {
  const independent = buildUsCompanyIntroData({}, {
    核心业务: "企业工作流平台。",
    产品与服务: "流程编排器和审计控制台。"
  });
  const fallback = buildUsCompanyIntroData({}, { 核心业务: "企业工作流平台。" });

  assert.equal(independent.products.content, "流程编排器和审计控制台。");
  assert.equal(fallback.products.content, "企业工作流平台。");
});

test("US profile formatted sections service normalizes financing tables", () => {
  const formatted = buildUsCompanyFormattedSections({
    title: "Acme AI",
    fundingDate: "2026-07-01",
    fundingRound: "Series A",
    fundingAmount: "$12M",
    investors: "Example Ventures"
  }, {}, { basicInfo: { 公司名称: "Acme AI" } });

  assert.equal(formatted["公司基本信息"].kind, "basicInfoData");
  assert.equal(formatted["本轮融资"].rounds[0].amount, "$12M");
});

test("US profile evidence service keeps source references out of field evidence", () => {
  const evidence = buildUsCompanyFieldEvidence({
    fieldConfidence: [{
      field: "fundingAmount",
      value: "$12M",
      evidenceCount: 2,
      sourceUrl: "https://news.example/acme",
      sourceTitle: "Funding news"
    }]
  }, [{ id: "s1", title: "Funding news", url: "https://news.example/acme" }]);

  assert.equal(evidence.some((item) => item.fieldLabel === "融资金额" && item.status === "verified"), true);
  assert.equal(evidence.some((item) => item.fieldLabel === "引用源"), false);
});

test("US profile timeline service formats versions and standard times", () => {
  const timeline = buildUsCompanyTimeline({}, {
    versions: [{ versionNo: 2, createdAt: "2026-07-01T12:30:00Z", reason: "更新融资信息" }]
  });

  assert.deepEqual(timeline, [{ date: "2026-07-01 12:30", text: "v2：更新融资信息" }]);
  assert.equal(formatStandardTime("2026-07-01T12:30:00Z"), "2026-07-01 12:30:00 UTC");
});
