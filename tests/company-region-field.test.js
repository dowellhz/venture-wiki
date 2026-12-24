"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  COMPANY_REGION_FIELD_VERSION,
  applyCompanyRegionFields,
  buildCompanyRegionInput
} = require("../shared/company-region-field.js");

test("applyCompanyRegionFields adds auditable region fields", () => {
  const company = applyCompanyRegionFields({
    title: "URTOPIA",
    type: "公司",
    companyIntroData: { basicInfo: { 总部地址: "浙江省嘉兴市" } }
  }, { now: () => new Date("2026-07-13T00:00:00.000Z") });

  assert.equal(company.companyRegion, "CN");
  assert.deepEqual(company.companyRegionDetails, {
    countryCode: "CN",
    countryName: "中国",
    confidence: "high",
    reason: "结构化总部/注册地字段显示中国归属",
    evidence: "浙江省",
    classifierVersion: COMPANY_REGION_FIELD_VERSION,
    classifiedAt: "2026-07-13T00:00:00.000Z"
  });
});

test("applyCompanyRegionFields preserves an existing region unless forced", () => {
  const original = {
    title: "Manual Company",
    companyRegion: "OVERSEAS",
    companyRegionDetails: { reason: "人工确认" }
  };
  assert.equal(applyCompanyRegionFields(original), original);
  assert.equal(applyCompanyRegionFields(original, {
    force: true,
    now: () => new Date("2026-07-13T00:00:00.000Z")
  }).companyRegion, "UNKNOWN");
});

test("applyCompanyRegionFields refreshes automatic classification after headquarters changes", () => {
  const original = applyCompanyRegionFields({
    title: "Relocating Company",
    basicInfo: { 总部地址: "Los Angeles" }
  }, { now: () => new Date("2026-07-13T00:00:00.000Z") });
  const moved = applyCompanyRegionFields({
    ...original,
    basicInfo: { 总部地址: "上海市" }
  }, {
    refreshAutomatic: true,
    now: () => new Date("2026-07-14T00:00:00.000Z")
  });

  assert.equal(moved.companyRegion, "CN");
  assert.equal(moved.companyRegionDetails.countryCode, "CN");
  assert.equal(moved.companyRegionDetails.classifiedAt, "2026-07-14T00:00:00.000Z");
});

test("applyCompanyRegionFields does not churn unchanged automatic classification", () => {
  const original = applyCompanyRegionFields({
    title: "Stable Company",
    basicInfo: { 总部地址: "上海市" }
  }, { now: () => new Date("2026-07-13T00:00:00.000Z") });
  const refreshed = applyCompanyRegionFields(original, {
    refreshAutomatic: true,
    now: () => new Date("2026-07-14T00:00:00.000Z")
  });

  assert.equal(refreshed, original);
});

test("company region fields handle invalid input and default classification details", () => {
  assert.equal(applyCompanyRegionFields(null), null);
  assert.equal(applyCompanyRegionFields("company"), "company");
  const classified = applyCompanyRegionFields({ nameEn: "Unknown Co" }, { now: () => new Date("2026-07-14T00:00:00.000Z") });
  assert.equal(classified.companyRegion, "UNKNOWN");
  assert.equal(classified.companyRegionDetails.countryCode, "");
  assert.equal(classified.companyRegionDetails.countryName, "");
  assert.equal(classified.companyRegionDetails.confidence, "low");
  assert.equal(classified.companyRegionDetails.classifierVersion, 2);
});

test("company region input collects structured field and nested evidence fallbacks", () => {
  const input = buildCompanyRegionInput({
    companyName: "Acme",
    nameZh: "艾克米",
    nameEn: "Acme Inc",
    country: "US",
    companyCountry: "United States",
    nation: "USA",
    headquarters: "New York",
    headquartersText: "Boston",
    aiNormalization: { headquartersText: "Seattle" },
    registeredAddress: "Delaware",
    address: "Street",
    location: "US",
    basicInfo: { 总部地址: "Boston" },
    fundingAmount: "$10M",
    financingAmount: "$9M",
    financingCurrency: "USD",
    oneLinerZh: "美国软件公司",
    description: "Description",
    businessOverview: "Business",
    industry: "Software",
    companyIntro: "Intro",
    sections: {
      公司简介: { content: "Section intro", list: ["one", null, 2] },
      公司基本信息: "Basic",
      公司定位: "Position",
      核心业务: "Core",
      产品与服务: "Products"
    },
    companyIntroData: { positioning: { content: "Position data" } },
    formattedSections: { 融资历史: [{ amount: "$10M" }] }
  });
  assert.equal(input.companyName, "Acme");
  assert.equal(input.headquarters, "Boston");
  assert.equal(input.headquartersLocation, "Seattle");
  assert.equal(input.financingAmount, "$10M");
  assert.equal(input.summary, "美国软件公司");
  assert.match(input.evidenceTexts.join(" "), /Section intro/);
  assert.match(input.evidenceTexts.join(" "), /\$10M/);
});

test("company region input uses title and intro basic-info precedence", () => {
  const input = buildCompanyRegionInput({
    title: "Title",
    companyName: "Company",
    nameZh: "中文",
    nameEn: "English",
    companyIntroData: { basicInfo: { country: "Singapore" } },
    summary: "Summary",
    financingAmount: "S$1M"
  });
  assert.equal(input.companyName, "Title");
  assert.equal(input.basicInfo.country, "Singapore");
  assert.equal(input.summary, "Summary");
  assert.equal(input.financingAmount, "S$1M");
});

test("company region input reads canonical identity headquarters", () => {
  const input = buildCompanyRegionInput({
    title: "北极智源",
    companyIdentity: { headquarters: "新加坡" }
  });

  assert.equal(input.headquarters, "新加坡");
});
