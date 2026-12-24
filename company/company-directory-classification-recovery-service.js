"use strict";

const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");

function buildCorroboratedClassificationRecovery(entry = {}, taxonomy = []) {
  if (entry.type !== "公司") return null;
  const raw = entry.directoryCategoryClassification;
  if (!raw || !["ai", "manual"].includes(raw.method)) return null;
  if (normalizeCompanyDirectoryClassification(raw, entry, taxonomy)) return null;
  const refreshed = normalizeCompanyDirectoryClassification(raw, entry, taxonomy, {
    refreshSignatures: true
  });
  if (!refreshed?.categories?.length) return null;
  const expectedField = formatCategories(refreshed.categories);
  const corroboratingFields = [
    entry.sections?.投资领域,
    entry.companyIntroData?.basicInfo?.投资领域
  ].map(normalizeField).filter(Boolean);
  if (!corroboratingFields.includes(normalizeField(expectedField))) return null;
  return {
    changed: true,
    reason: "stale_signature_with_synced_investment_field",
    investmentField: expectedField,
    classification: refreshed,
    entry: {
      ...entry,
      directoryCategoryClassification: refreshed
    }
  };
}

function formatCategories(categories = []) {
  return categories
    .map(({ level1, level2 }) => `${level1} / ${level2}`)
    .join("；");
}

function normalizeField(value = "") {
  return String(value || "")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s*；\s*/g, "；")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = {
  buildCorroboratedClassificationRecovery,
  formatCategories,
  normalizeField
};
