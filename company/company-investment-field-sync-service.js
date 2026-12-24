"use strict";

const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  projectCompanyInvestmentField
} = require("../shared-company/company-investment-field-projection.js");

function buildCompanyInvestmentFieldSync(entry = {}, taxonomy = []) {
  if (entry.type !== "公司") return null;
  const classification = normalizeCompanyDirectoryClassification(
    entry.directoryCategoryClassification,
    entry,
    taxonomy
  );
  if (!classification?.categories?.length) return null;

  const primary = classification.categories[0];
  const investmentField = `${primary.level1} / ${primary.level2}`;
  const nextEntry = projectCompanyInvestmentField(entry, investmentField);
  const nextClassification = normalizeCompanyDirectoryClassification(
    classification,
    nextEntry,
    taxonomy,
    { refreshSignatures: true }
  );
  const fieldChanged = hasInvestmentFieldProjectionChanged(entry, nextEntry);
  const classificationChanged = !haveEquivalentCategories(
    entry.directoryCategoryClassification?.categories,
    nextClassification?.categories
  );
  const changed = fieldChanged
    || classificationChanged
    || entry.directoryCategoryClassification?.sourceSignature !== nextClassification?.sourceSignature;

  return {
    changed,
    fieldChanged,
    investmentField,
    entry: { ...nextEntry, directoryCategoryClassification: nextClassification }
  };
}

function hasInvestmentFieldProjectionChanged(previous = {}, next = {}) {
  const previousFormattedFields = previous.formattedSections?.["公司基本信息"]?.fields || {};
  const nextFormattedFields = next.formattedSections?.["公司基本信息"]?.fields || {};
  return String(previous.sections?.投资领域 || "").trim() !== String(next.sections?.投资领域 || "").trim()
    || String(previous.companyIntroData?.basicInfo?.投资领域 || "").trim()
      !== String(next.companyIntroData?.basicInfo?.投资领域 || "").trim()
    || String(previous.companyIntroData?.basicInfo?.所属行业 || "").trim()
      !== String(next.companyIntroData?.basicInfo?.所属行业 || "").trim()
    || String(previous.companyIntroData?.basicInfo?.fields?.投资领域 || "").trim()
      !== String(next.companyIntroData?.basicInfo?.fields?.投资领域 || "").trim()
    || String(previous.companyIntroData?.basicInfo?.fields?.所属行业 || "").trim()
      !== String(next.companyIntroData?.basicInfo?.fields?.所属行业 || "").trim()
    || String(previousFormattedFields.所属行业 || "").trim()
      !== String(nextFormattedFields.所属行业 || "").trim()
    || Object.hasOwn(previousFormattedFields, "投资领域");
}

function haveEquivalentCategories(previous = [], next = []) {
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) return false;
  return previous.every((category, index) => {
    const candidate = next[index];
    return String(category?.level1 || "").trim() === String(candidate?.level1 || "").trim()
      && String(category?.level2 || "").trim() === String(candidate?.level2 || "").trim()
      && Number(category?.confidence || 0) === Number(candidate?.confidence || 0)
      && String(category?.reason || "").trim() === String(candidate?.reason || "").trim();
  });
}

module.exports = { buildCompanyInvestmentFieldSync };
