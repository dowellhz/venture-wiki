"use strict";

const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  getAuthoritativeCompanyDirectoryCategoryPairs,
  normalizeCompanyTaxonomy
} = require("../shared/company-investment-category-matcher.js");
const {
  projectCompanyInvestmentField,
  projectFormattedCompanyBasicInfo
} = require("../shared-company/company-investment-field-projection.js");

function resolveUsCompanyInvestmentField(company = {}, taxonomy = investmentFieldTaxonomy) {
  const projected = readProjectedInvestmentField(company, taxonomy);
  if (projected) return projected;
  const primary = getAuthoritativeCompanyDirectoryCategoryPairs(company, taxonomy)[0];
  return formatUsCompanyInvestmentCategory(primary);
}

function projectUsCompanyInvestmentField(company = {}, taxonomy = investmentFieldTaxonomy) {
  const investmentField = resolveUsCompanyInvestmentField(company, taxonomy);
  const classification = company.directoryCategoryClassification;
  return projectCompanyInvestmentField({
    ...company,
    ...(classification && typeof classification === "object" ? {
      directoryCategoryClassification: {
        ...classification,
        categories: Array.isArray(classification.categories) ? classification.categories.slice(0, 1) : []
      }
    } : {})
  }, investmentField, { allowEmpty: true });
}

function readProjectedInvestmentField(company = {}, taxonomy = investmentFieldTaxonomy) {
  if (company.directoryProjection !== true) return "";
  const projected = String(company.directoryInvestmentFieldText || "").replace(/\s+/g, " ").trim();
  if (!projected) return "";
  return listTaxonomyInvestmentFields(taxonomy).has(projected) ? projected : "";
}

function formatUsCompanyInvestmentCategory(category = null) {
  const level1 = String(category?.level1 || "").trim();
  const level2 = String(category?.level2 || "").trim();
  return level1 && level2 ? `${level1} / ${level2}` : "";
}

function listTaxonomyInvestmentFields(taxonomy = investmentFieldTaxonomy) {
  return new Set(normalizeCompanyTaxonomy(taxonomy).flatMap((category) => (
    category.level2.map((level2) => `${category.level1} / ${level2}`)
  )));
}

module.exports = {
  formatUsCompanyInvestmentCategory,
  projectFormattedBasicInfo: projectFormattedCompanyBasicInfo,
  projectUsCompanyInvestmentField,
  readProjectedInvestmentField,
  resolveUsCompanyInvestmentField
};
