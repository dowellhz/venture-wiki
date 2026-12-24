"use strict";

const { Result } = require("../shared/result.js");
const {
  getCompanyDirectoryClassificationSignature
} = require("../shared/company-investment-category-matcher.js");
const {
  isUnclassifiedCompanyDirectoryClassification,
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  buildCompanyInvestmentFieldSync
} = require("./company-investment-field-sync-service.js");
const { isSmokeFixtureEntry } = require("../shared/transient-entry-policy.js");

function selectCompanyDirectoryClassificationTargets(entries = [], taxonomy = [], {
  company = "",
  force = false,
  missingOnly = false,
  unclassifiedOnly = false,
  limit = Number.MAX_SAFE_INTEGER
} = {}) {
  const query = String(company || "").trim();
  return (entries || [])
    .filter((entry) => entry?.type === "公司")
    .filter((entry) => !isSmokeFixtureEntry(entry))
    .filter((entry) => !query || String(entry.title || "").includes(query))
    .filter((entry) => {
      const current = hasCurrentClassification(entry, taxonomy);
      if (unclassifiedOnly) {
        return !current || isUnclassifiedCompanyDirectoryClassification(entry, taxonomy);
      }
      if (missingOnly) return !current;
      return force || !current;
    })
    .slice(0, Math.max(1, Number(limit) || Number.MAX_SAFE_INTEGER));
}

function hasCurrentClassification(entry = {}, taxonomy = []) {
  const classification = normalizeCompanyDirectoryClassification(
    entry.directoryCategoryClassification,
    entry,
    taxonomy
  );
  return Boolean(
    classification
    && classification.sourceSignature === getCompanyDirectoryClassificationSignature(entry)
  );
}

async function persistCompanyDirectoryAiClassification({
  store,
  entry,
  classification,
  taxonomy = [],
  executionLease = null,
  actor = "公司目录 AI 重建",
  now = () => new Date().toISOString()
} = {}) {
  if (!store || !entry?.id || !classification?.categories?.length) {
    return Result.fail("公司目录 AI 分类写入参数不完整");
  }
  if (executionLease && typeof store.applyCompanyDirectoryClassification !== "function") {
    return Result.fail("分类执行需要支持租约与版本校验的存储", { code: "CLASSIFICATION_EXECUTION_UNAVAILABLE" });
  }
  const normalizedClassification = normalizeCompanyDirectoryClassification(
    classification,
    entry,
    taxonomy,
    { refreshSignatures: true }
  );
  if (!normalizedClassification) {
    return Result.fail(`AI 分类结果不在当前分类树中：${entry.title || entry.id}`);
  }
  const sync = buildCompanyInvestmentFieldSync({
    ...entry,
    directoryCategoryClassification: normalizedClassification
  }, taxonomy);
  if (!sync) return Result.fail(`分类结果无法同步到投资领域：${entry.title || entry.id}`);

  if (typeof store.applyCompanyDirectoryClassification !== "function") {
    return Result.fail("公司目录分类原子命令不可用");
  }
  const eventAt = now();
  const write = await store.applyCompanyDirectoryClassification({
    entryId: entry.id,
    expectedRevision: entry.entryRevision,
    expectedEntry: entry,
    expectedTaxonomy: taxonomy,
    executionLease,
    classification: normalizedClassification,
    investmentField: sync.investmentField,
    actor,
    reason: "应用公司目录 AI 权威分类",
    source: "company_directory_ai_classification",
    auditType: "company.directory_category_classification.ai_applied",
    at: eventAt
  });
  if (write?.ok !== true) {
    return Result.fail(write?.error || "公司目录 AI 分类写入失败", {
      code: write?.code || "CLASSIFICATION_WRITE_FAILED",
      versionRecorded: false
    });
  }
  return Result.ok({
    entry: write.entry || sync.entry,
    investmentField: sync.investmentField,
    versionRecorded: true,
    versionId: write.versionId || ""
  });
}

module.exports = {
  hasCurrentClassification,
  persistCompanyDirectoryAiClassification,
  selectCompanyDirectoryClassificationTargets
};
