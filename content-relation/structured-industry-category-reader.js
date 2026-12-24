"use strict";

function readStructuredIndustryCategories(record = {}) {
  const sources = [
    {
      path: "directoryCategoryClassification.categories",
      values: record.directoryCategoryClassification?.categories
    },
    {
      path: "industryCategories",
      values: record.industryCategories
    },
    {
      path: "researchPlan.industryCategories",
      values: record.researchPlan?.industryCategories
    },
    {
      path: "data.industryCategories",
      values: record.data?.industryCategories
    }
  ];
  const byKey = new Map();
  for (const source of sources) {
    for (const value of Array.isArray(source.values) ? source.values : []) {
      const level1 = String(value?.level1 || "").trim();
      const level2 = String(value?.level2 || "").trim();
      const taxonomyId = String(value?.taxonomyId || value?.categoryId || "").trim();
      if (!level1 && !level2) continue;
      const key = taxonomyId || `${level1}:${level2}`;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        level1,
        level2,
        taxonomyId,
        key,
        path: source.path
      });
    }
  }
  return Array.from(byKey.values());
}

module.exports = { readStructuredIndustryCategories };
