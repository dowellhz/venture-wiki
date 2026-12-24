"use strict";

const {
  getCompanyInvestmentCategoryPairs,
  looksLikeCompanyTaxonomyListing,
  normalizeCompanyTaxonomy
} = require("../shared/company-investment-category-matcher.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");
const { buildCompanyInvestmentFieldSync } = require("./company-investment-field-sync-service.js");

function createCompanyTaxonomyAuditService() {
  function audit(entries = [], taxonomy = [], options = {}) {
    const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
    const findings = [];
    const gapCounts = new Map();
    const categoryCounts = new Map();
    const companies = (entries || []).filter((entry) => entry?.type === "公司");

    for (const entry of companies) {
      const rawClassification = entry.directoryCategoryClassification;
      const classification = normalizeCompanyDirectoryClassification(
        rawClassification,
        entry,
        normalizedTaxonomy
      );
      const categories = getCompanyInvestmentCategoryPairs(entry, normalizedTaxonomy);
      for (const category of categories) increment(categoryCounts, `${category.level1}/${category.level2}`);

      const investmentField = [
        entry.sections?.投资领域,
        entry.companyIntroData?.basicInfo?.投资领域,
        entry.companyIntroData?.basicInfo?.所属行业
      ].filter(Boolean).join("\n");
      const issues = [];
      if (!rawClassification) issues.push("missing_authoritative_classification");
      else if (!classification) issues.push("stale_or_invalid_classification");
      if (looksLikeCompanyTaxonomyListing(investmentField, normalizedTaxonomy)) {
        issues.push("taxonomy_listing_pollution");
      }
      if (!classification && categories.length > 1) issues.push("multi_category_rule_fallback");
      if (classification && buildCompanyInvestmentFieldSync(entry, normalizedTaxonomy)?.fieldChanged) {
        issues.push("investment_field_out_of_sync");
      }
      if (classification?.taxonomyGap) {
        issues.push("taxonomy_gap");
        increment(gapCounts, `${classification.taxonomyGap.level1}/${classification.taxonomyGap.proposedLevel2}`);
      }
      if (issues.length) {
        findings.push({
          entryId: entry.id || "",
          title: entry.title || "",
          issues,
          method: classification?.method || "fallback",
          categories,
          taxonomyGap: classification?.taxonomyGap || null
        });
      }
    }

    return {
      ok: true,
      companies: companies.length,
      authoritative: companies.length - findings.filter(hasClassificationIssue).length,
      findings: findings.length,
      issueCounts: countIssues(findings),
      taxonomyGaps: sortedCounts(gapCounts),
      categoryCounts: sortedCounts(categoryCounts),
      samples: findings.slice(0, normalizeLimit(options.sampleLimit, 100))
    };
  }

  return { audit };
}

function hasClassificationIssue(finding = {}) {
  return finding.issues?.some((issue) => [
    "missing_authoritative_classification",
    "stale_or_invalid_classification"
  ].includes(issue));
}

function countIssues(findings = []) {
  const counts = new Map();
  for (const finding of findings) {
    for (const issue of finding.issues || []) increment(counts, issue);
  }
  return Object.fromEntries(sortedCounts(counts).map((item) => [item.key, item.count]));
}

function increment(counts, key) {
  counts.set(key, Number(counts.get(key) || 0) + 1);
}

function sortedCounts(counts = new Map()) {
  return Array.from(counts, ([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, "zh-CN"));
}

function normalizeLimit(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

module.exports = { createCompanyTaxonomyAuditService };
