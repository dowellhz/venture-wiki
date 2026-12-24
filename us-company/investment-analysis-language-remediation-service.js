"use strict";

const { Result } = require("../shared/result.js");
const {
  INVESTMENT_ANALYSIS_SECTIONS,
  normalizeInvestmentAnalysisField
} = require("../shared-company/research/investment-analysis-language-normalizer.js");

function createUsCompanyInvestmentAnalysisLanguageRemediationService({
  store,
  now = () => new Date().toISOString()
} = {}) {
  async function run({ since = "", execute = false, actor = "system" } = {}) {
    const cutoff = Date.parse(since);
    if (!Number.isFinite(cutoff)) return Result.fail("valid --since timestamp required");
    if (!store?.readUsCompanyRecords) return Result.fail("US company reader required");
    if (execute && (!store?.recordUsCompanyVersion || !store?.upsertUsCompanyRecord)) {
      return Result.fail("US company versioned writer required");
    }
    try {
      const companies = (await store.readUsCompanyRecords())
        .filter((company) => companyTimestamp(company) >= cutoff);
      const changed = companies.map(buildLanguagePatch).filter((item) => item.changedSections.length);
      if (!execute) return Result.ok(buildSummary({ since, execute, companies, changed, written: [] }));
      const written = [];
      for (const item of changed) {
        const current = await store.readUsCompanyById?.(item.company.id) || item.company;
        const latestPatch = buildLanguagePatch(current);
        if (!latestPatch.changedSections.length) continue;
        const version = await store.recordUsCompanyVersion({
          company: current,
          actor,
          reason: `投资分析来源措辞清理：${latestPatch.changedSections.join("、")}`,
          source: "us_company_investment_analysis_language_normalization"
        });
        if (version?.ok !== true) {
          return Result.fail(version?.error || "US company language remediation snapshot failed", {
            ...buildSummary({ since, execute, companies, changed, written }),
            failedCompanyId: current.id
          });
        }
        const updatedAt = now();
        const next = { ...current, sections: latestPatch.sections, updatedAt };
        const write = await store.upsertUsCompanyRecord(next, {
          companyId: current.id,
          updatedAt,
          status: next.status || "已发布"
        });
        if (write?.ok !== true) {
          return Result.fail(write?.error || "US company language remediation write failed", {
            ...buildSummary({ since, execute, companies, changed, written }),
            failedCompanyId: current.id,
            rollbackVersionId: version.id || ""
          });
        }
        written.push({
          companyId: current.id,
          title: current.title || current.nameEn || current.companyName || "",
          changedSections: latestPatch.changedSections,
          versionId: version.id || ""
        });
      }
      return Result.ok(buildSummary({ since, execute, companies, changed, written }));
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { run };
}

function buildLanguagePatch(company = {}) {
  const sections = { ...(company.sections && typeof company.sections === "object" ? company.sections : {}) };
  const changedSections = [];
  for (const section of INVESTMENT_ANALYSIS_SECTIONS) {
    const before = String(sections[section] || "");
    const after = normalizeInvestmentAnalysisField(section, before);
    if (after === before) continue;
    sections[section] = after;
    changedSections.push(section);
  }
  return { company, sections, changedSections };
}

function buildSummary({ since, execute, companies, changed, written }) {
  return {
    mode: execute ? "execute" : "dry-run",
    since: new Date(Date.parse(since)).toISOString(),
    scanned: companies.length,
    matched: changed.length,
    written: written.length,
    companies: execute
      ? written
      : changed.map((item) => ({
          companyId: item.company.id,
          title: item.company.title || item.company.nameEn || item.company.companyName || "",
          changedSections: item.changedSections
        }))
  };
}

function companyTimestamp(company = {}) {
  for (const value of [company.createdAt, company.created_at, company.discoveredAt, company.firstSeenAt]) {
    const parsed = Date.parse(value || "");
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

module.exports = {
  buildLanguagePatch,
  companyTimestamp,
  createUsCompanyInvestmentAnalysisLanguageRemediationService
};
