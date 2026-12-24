"use strict";

const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  buildUnclassifiedCompanyDirectoryClassification,
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");

function createUsCompanyDirectoryClassificationService({
  classifyCompanyDirectory = null,
  taxonomy = investmentFieldTaxonomy,
  now = () => new Date().toISOString()
} = {}) {
  async function classify(company = {}, context = {}) {
    const classifiedAt = context.classifiedAt || now();
    const evidenceSourceIds = context.evidenceSourceIds || company.sourceIds || [];
    if (typeof classifyCompanyDirectory === "function") {
      try {
        const result = await classifyCompanyDirectory(company, taxonomy, {
          ...context,
          actor: context.actor || "海外公司目录分类",
          candidateMode: "taxonomy"
        });
        const normalized = normalizeCompanyDirectoryClassification({
          ...(result || {}),
          evidenceSourceIds
        }, company, taxonomy, { classifiedAt });
        if (normalized) return keepPrimaryCategory(normalized);
      } catch (error) {
        if (context.signal?.aborted) throw error;
      }
    }
    return keepPrimaryCategory(buildUnclassifiedCompanyDirectoryClassification(company, taxonomy, {
      classifiedAt,
      evidenceSourceIds,
      reason: "分类模型未返回可验证的标准主营类目"
    }));
  }

  return { classify, taxonomy };
}

function keepPrimaryCategory(classification = {}) {
  return {
    ...classification,
    categories: Array.isArray(classification.categories) ? classification.categories.slice(0, 1) : []
  };
}

module.exports = { createUsCompanyDirectoryClassificationService, keepPrimaryCategory };
