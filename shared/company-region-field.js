"use strict";

const { classifyCompanyRegion, REGION } = require("./company-region-classifier.js");

const COMPANY_REGION_FIELD_VERSION = 2;
const VALID_REGIONS = new Set(Object.values(REGION));

function applyCompanyRegionFields(company = {}, options = {}) {
  if (!company || typeof company !== "object") return company;
  const isAutomatic = Number(company.companyRegionDetails?.classifierVersion || 0) > 0;
  const shouldRefresh = options.refreshAutomatic && isAutomatic;
  if (!options.force && !shouldRefresh && VALID_REGIONS.has(company.companyRegion)) return company;
  const result = classifyCompanyRegion(buildCompanyRegionInput(company));
  if (shouldRefresh && isSameClassification(company, result)) return company;
  const classifiedAt = typeof options.now === "function"
    ? options.now().toISOString()
    : new Date().toISOString();
  return {
    ...company,
    companyRegion: result.region,
    companyRegionDetails: {
      countryCode: result.countryCode || "",
      countryName: result.countryName || "",
      confidence: result.confidence || "low",
      reason: result.reason || "",
      evidence: result.evidence || "",
      classifierVersion: COMPANY_REGION_FIELD_VERSION,
      classifiedAt
    }
  };
}

function isSameClassification(company = {}, result = {}) {
  const details = company.companyRegionDetails || {};
  return company.companyRegion === result.region
    && String(details.countryCode || "") === String(result.countryCode || "")
    && String(details.countryName || "") === String(result.countryName || "")
    && String(details.confidence || "") === String(result.confidence || "")
    && String(details.reason || "") === String(result.reason || "")
    && String(details.evidence || "") === String(result.evidence || "")
    && Number(details.classifierVersion || 0) === COMPANY_REGION_FIELD_VERSION;
}

function buildCompanyRegionInput(company = {}) {
  const basicInfo = company.companyIntroData?.basicInfo || company.basicInfo || {};
  return {
    companyName: company.title || company.companyName || company.nameZh || company.nameEn || "",
    country: company.country,
    companyCountry: company.companyCountry,
    nation: company.nation,
    headquarters: company.headquartersText
      || company.headquarters
      || company.companyIdentity?.headquarters
      || company.companyProfile?.identity?.headquarters,
    headquartersLocation: company.aiNormalization?.headquartersText,
    registeredAddress: company.registeredAddress,
    address: company.address,
    location: company.location,
    basicInfo,
    financingAmount: company.fundingAmount || company.financingAmount,
    financingCurrency: company.financingCurrency,
    summary: company.summary || company.oneLinerZh,
    description: company.description,
    business: company.businessOverview,
    industry: company.industry,
    evidenceTexts: [
      company.companyIntro,
      textOf(company.sections?.["公司简介"]),
      textOf(company.sections?.["公司基本信息"]),
      textOf(company.sections?.["公司定位"]),
      textOf(company.sections?.["核心业务"]),
      textOf(company.sections?.["产品与服务"]),
      textOf(company.companyIntroData),
      textOf(company.formattedSections)
    ]
  };
}

function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(" ");
  if (typeof value === "object") return Object.values(value).map(textOf).filter(Boolean).join(" ");
  return String(value);
}

module.exports = {
  COMPANY_REGION_FIELD_VERSION,
  applyCompanyRegionFields,
  buildCompanyRegionInput
};
