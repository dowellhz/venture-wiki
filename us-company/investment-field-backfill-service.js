"use strict";

const { Result } = require("../shared/result.js");
const {
  projectUsCompanyInvestmentField,
  resolveUsCompanyInvestmentField
} = require("./investment-field-service.js");

function createUsCompanyInvestmentFieldBackfillService({ store, now = () => new Date().toISOString() } = {}) {
  async function run({ execute = false, limit = 0 } = {}) {
    if (!store?.readUsCompanyRecords) return Result.fail("US company store required");
    const companies = await store.readUsCompanyRecords();
    const candidates = (companies || [])
      .map(buildInvestmentFieldBackfill)
      .filter(Boolean)
      .slice(0, Math.max(0, Number(limit) || 0) || undefined);
    if (!execute) return Result.ok({ mode: "dry-run", total: companies.length, changed: candidates.length, candidates });
    if (!store.upsertUsCompanyRecord) return Result.fail("US company writer required");
    const updated = [];
    for (const candidate of candidates) {
      const company = companies.find((item) => item.id === candidate.id);
      const next = applyInvestmentFieldBackfill(company, candidate.investmentField);
      if (typeof store.recordUsCompanyVersion !== "function") {
        return Result.fail("US company version writer required for reversible backfill");
      }
      const version = await store.recordUsCompanyVersion({
        company,
        actor: "scripts/backfill-us-company-investment-fields",
        reason: "应用 US 目录权威投资领域前快照",
        source: "us_company_investment_field_backfill"
      });
      if (version?.ok !== true) {
        return Result.fail(version?.error || `US company version snapshot failed: ${candidate.id}`);
      }
      const write = await store.upsertUsCompanyRecord(next, {
        companyId: next.id,
        updatedAt: next.updatedAt,
        status: next.status || "已发布"
      });
      if (write?.ok !== true) {
        return Result.fail(write?.error || `US company investment field write failed: ${candidate.id}`, {
          versionRecorded: true,
          versionId: version.id || ""
        });
      }
      updated.push({ ...candidate, backfilledAt: now(), versionId: version.id || "" });
    }
    return Result.ok({ mode: "execute", total: companies.length, changed: updated.length, candidates: updated });
  }

  return { run };
}

function buildInvestmentFieldBackfill(company = {}) {
  if (!company.id) return null;
  const investmentField = resolveUsCompanyInvestmentField(company);
  if (!investmentField) return null;
  const storedSection = String(company.sections?.["投资领域"] || "").trim();
  const storedBasicInfo = String(company.companyIntroData?.basicInfo?.["投资领域"] || "").trim();
  const hasExtraCategories = Array.isArray(company.directoryCategoryClassification?.categories)
    && company.directoryCategoryClassification.categories.length > 1;
  if (storedSection === investmentField && storedBasicInfo === investmentField && !hasExtraCategories) return null;
  return {
    id: company.id,
    title: company.title || "",
    previousInvestmentField: storedSection || storedBasicInfo,
    investmentField
  };
}

function applyInvestmentFieldBackfill(company = {}, investmentField = "") {
  const value = String(investmentField || "").trim();
  if (!value || resolveUsCompanyInvestmentField(company) !== value) return company;
  return projectUsCompanyInvestmentField(company);
}

module.exports = {
  applyInvestmentFieldBackfill,
  buildInvestmentFieldBackfill,
  createUsCompanyInvestmentFieldBackfillService
};
