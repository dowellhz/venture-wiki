"use strict";

const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");

function projectWeeklyFinancingTopicEvidence(primary = {}, fallback = {}) {
  const safePrimary = primary && typeof primary === "object" ? primary : {};
  const safeFallback = fallback && typeof fallback === "object" ? fallback : {};
  const company = hasCompanyProfile(safePrimary) ? safePrimary : safeFallback;
  const secondary = company === safePrimary ? safeFallback : safePrimary;
  const directoryClassification = readCurrentDirectoryClassification(company)
    || readCurrentDirectoryClassification(secondary);
  return {
    directoryClassification,
    investmentField: firstText(
      company.sections?.投资领域,
      company.companyIntroData?.basicInfo?.投资领域,
      company.investmentField,
      secondary.sections?.投资领域,
      secondary.companyIntroData?.basicInfo?.投资领域,
      secondary.investmentField
    ),
    industry: firstText(
      company.industry,
      company.category,
      company.companyIntroData?.basicInfo?.所属行业,
      secondary.industry,
      secondary.sector,
      secondary.category
    ),
    summary: firstText(company.summary, company.description, secondary.summary, secondary.description),
    business: firstText(
      company.sections?.核心业务,
      company.sections?.产品与服务,
      company.business,
      company.businessOverview,
      secondary.business,
      secondary.description
    )
  };
}

function readCurrentDirectoryClassification(company = {}) {
  if (!company?.directoryCategoryClassification) return null;
  return normalizeCompanyDirectoryClassification(
    company.directoryCategoryClassification,
    company,
    investmentFieldTaxonomy
  );
}

function hasCompanyProfile(value = {}) {
  return Boolean(
    value?.directoryCategoryClassification
    || value?.sections
    || value?.companyIntroData
    || value?.businessOverview
  );
}

function firstText(...values) {
  return values.map((value) => String(value || "").replace(/\s+/g, " ").trim()).find(Boolean) || "";
}

module.exports = {
  projectWeeklyFinancingTopicEvidence
};
