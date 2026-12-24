"use strict";

const COMMAND_FIELDS = Object.freeze({
  "company.people_links": ["peopleLinks"],
  "company.directory_classification": [
    "directoryCategoryClassification", "sections", "companyIntroData",
    "currentVersionId", "currentVersionNo"
  ],
  "entry.search_document": ["searchDocument", "searchDocumentMeta"],
  "company.auto_remediation": ["autoRemediation"],
  "company.region": ["companyRegion", "companyRegionDetails"],
  "company.profile_isolation": ["companyProfileQuality", "updatedAt"],
  "company.profile_lineage": ["fieldEvidence", "companyProfile", "companyProfileQuality"]
});

function mergeInvestmentField(companyIntroData, investmentField) {
  if (!investmentField) return companyIntroData || {};
  const value = companyIntroData && typeof companyIntroData === "object" ? companyIntroData : {};
  return {
    ...value,
    basicInfo: {
      ...(value.basicInfo || {}),
      投资领域: investmentField,
      所属行业: investmentField
    }
  };
}

function normalizeExpectedRevision(value) {
  if (value === undefined || value === null || value === "") return null;
  const revision = Number(value);
  return Number.isInteger(revision) && revision >= 0 ? revision : null;
}

module.exports = { COMMAND_FIELDS, mergeInvestmentField, normalizeExpectedRevision };
