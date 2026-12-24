"use strict";

const { Result } = require("../shared/result.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const { buildCompanyInvestmentFieldSync } = require("./company-investment-field-sync-service.js");

function createCompanyDirectoryManualClassificationService({
  now = () => new Date().toISOString()
} = {}) {
  function build(entry = {}, taxonomy = [], input = {}) {
    if (entry.type !== "公司") return Result.fail("目标条目不是中文公司");
    const level1 = String(input.level1 || "").trim();
    const level2 = String(input.level2 || "").trim();
    const reason = String(input.reason || "人工核验主营业务").replace(/\s+/g, " ").trim().slice(0, 240);
    const classification = normalizeCompanyDirectoryClassification({
      method: "manual",
      classifiedAt: now(),
      evidenceSourceIds: entry.sourceIds || [],
      categories: [{ level1, level2, confidence: 1, reason }]
    }, entry, taxonomy, { refreshSignatures: true });
    if (!classification) return Result.fail(`分类不在当前分类树中：${level1} / ${level2}`);
    const sync = buildCompanyInvestmentFieldSync({
      ...entry,
      directoryCategoryClassification: classification
    }, taxonomy);
    if (!sync) return Result.fail("分类无法同步到投资领域");
    return Result.ok({
      entry: sync.entry,
      classification: sync.entry.directoryCategoryClassification,
      investmentField: sync.investmentField,
      changed: sync.changed
    });
  }

  return { build };
}

module.exports = { createCompanyDirectoryManualClassificationService };
