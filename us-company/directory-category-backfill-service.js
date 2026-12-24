"use strict";

const { Result } = require("../shared/result.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  hasUnclassifiedCompanyDirectoryCategory,
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const { createUsCompanyDirectoryClassificationService } = require("./directory-classification-service.js");
const { projectUsCompanyInvestmentField } = require("./investment-field-service.js");

function createUsCompanyDirectoryCategoryBackfillService({
  store = null,
  classifyCompanyDirectory = null,
  taxonomy = investmentFieldTaxonomy,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const classificationService = createUsCompanyDirectoryClassificationService({
    classifyCompanyDirectory,
    taxonomy,
    now
  });

  async function run(options = {}) {
    if (!store?.readUsCompanyRecords || !store?.upsertUsCompanyRecord) {
      return Result.fail("US company store required");
    }
    const companies = (await store.readUsCompanyRecords())
      .filter((company) => !options.company || String(company.title || "").toLowerCase().includes(String(options.company).toLowerCase()))
      .filter((company) => (
        options.unclassifiedOnly !== true
        || hasUnclassifiedCompanyDirectoryCategory(company.directoryCategoryClassification)
      ))
      .slice(0, normalizeLimit(options.limit));
    const stats = {
      apply: options.apply === true,
      scanned: companies.length,
      classified: 0,
      unclassified: 0,
      unchanged: 0,
      applied: 0,
      failed: 0,
      results: []
    };
    let nextIndex = 0;
    const processNext = async () => {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= companies.length) return;
      await processCompany(companies[index], stats, options);
      return processNext();
    };
    await Promise.all(Array.from(
      { length: Math.min(normalizeConcurrency(options.concurrency), companies.length) },
      () => processNext()
    ));
    return Result.ok(stats);
  }

  async function processCompany(company, stats, options) {
    const current = normalizeCompanyDirectoryClassification(company.directoryCategoryClassification, company, taxonomy);
    if (current && options.force !== true && options.unclassifiedOnly !== true) {
      stats.unchanged += 1;
      return;
    }
    try {
      const classification = await classificationService.classify(company, {
        actor: options.actor || "海外公司目录分类回填",
        evidenceSourceIds: company.sourceIds || [],
        classifiedAt: now()
      });
      const primary = classification.categories[0];
      const item = {
        companyId: company.id,
        title: company.title || "",
        previous: readLegacyCategoryText(company),
        method: classification.method,
        level1: primary.level1,
        level2: primary.level2,
        confidence: primary.confidence,
        reason: primary.reason,
        status: options.apply === true ? "applied" : "dry-run"
      };
      if (classification.method === "unclassified") stats.unclassified += 1;
      else stats.classified += 1;
      if (options.apply === true) {
        if (typeof store.recordUsCompanyVersion !== "function") {
          throw new Error("US company version writer required for reversible classification");
        }
        const version = await store.recordUsCompanyVersion({
          company,
          actor: options.actor || "海外公司目录分类回填",
          reason: "应用 US 公司目录 AI 分类前快照",
          source: "us_company_directory_ai_classification"
        });
        if (version?.ok !== true) {
          throw new Error(version?.error || "US company classification version snapshot failed");
        }
        const writeResult = await store.upsertUsCompanyRecord(projectUsCompanyInvestmentField({
          ...company,
          directoryCategoryClassification: classification
        }, taxonomy), {
          companyId: company.id,
          updatedAt: company.updatedAt || company.updated_at || now(),
          status: company.status
        });
        if (writeResult?.ok === false) throw new Error(writeResult.error || "US company classification write failed");
        stats.applied += 1;
        item.versionRecorded = true;
        item.versionId = version.id || "";
        await appendAuditEvent("us_company.directory_category_classification.backfilled", {
          actor: options.actor || "海外公司目录分类回填",
          companyId: company.id,
          companyName: company.title || "",
          categories: classification.categories
        }).catch(() => {});
      }
      stats.results.push(item);
    } catch (error) {
      stats.failed += 1;
      stats.results.push({
        companyId: company.id,
        title: company.title || "",
        previous: readLegacyCategoryText(company),
        status: "failed",
        error: error?.message || String(error)
      });
    }
  }

  return { run };
}

function readLegacyCategoryText(company = {}) {
  const basicInfo = company.companyIntroData?.basicInfo || {};
  return String(
    company.categoryText ||
    company.categoryLevel1 ||
    company.industryCategory ||
    company.industry ||
    company.investmentField ||
    basicInfo["投资领域"] ||
    basicInfo["所属行业"] ||
    company.sections?.["投资领域"] ||
    ""
  ).trim();
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.MAX_SAFE_INTEGER;
}

function normalizeConcurrency(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(8, parsed)) : 3;
}

module.exports = {
  createUsCompanyDirectoryCategoryBackfillService,
  readLegacyCategoryText
};
