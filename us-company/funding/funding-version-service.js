"use strict";

const { buildEntryVersionSnapshot, summarizeEntryVersionDiff } = require("../../entry/entry-version-service.js");

function buildUsCompanyVersionSnapshot(company = {}) {
  const snapshot = buildEntryVersionSnapshot(company);
  const sections = { ...(snapshot.sections || {}) };
  const formattedSections = { ...(snapshot.formattedSections || {}) };
  delete sections["本轮融资"];
  delete sections["融资历史"];
  delete formattedSections["本轮融资"];
  delete formattedSections["融资历史"];
  const companyIntroData = cloneWithoutFinancing(snapshot.companyIntroData);
  return {
    ...snapshot,
    sections,
    formattedSections,
    companyIntroData,
    directoryCategoryClassification: company.directoryCategoryClassification || null,
    fundingFacts: {
      claims: Array.isArray(company.fundingClaims) ? company.fundingClaims : [],
      canonicalEvents: Array.isArray(company.canonicalFundingEvents) ? company.canonicalFundingEvents : [],
      sourceRevision: company.fundingProjection?.sourceRevision || "",
      cumulativeAmount: company.cumulativeFundingAmount || "",
      cumulativeEvidence: company.cumulativeFundingEvidence || null
    }
  };
}

function summarizeUsCompanyVersionDiff(previous = null, next = {}) {
  const base = summarizeEntryVersionDiff(previous, next);
  const extraDetails = [];
  if (stableJson(previous?.fundingFacts || null) !== stableJson(next?.fundingFacts || null)) {
    extraDetails.push({ field: "fundingFacts", label: "融资事实", before: summarizeFundingFacts(previous?.fundingFacts), after: summarizeFundingFacts(next?.fundingFacts) });
  }
  if (stableJson(previous?.directoryCategoryClassification || null) !== stableJson(next?.directoryCategoryClassification || null)) {
    extraDetails.push({
      field: "directoryCategoryClassification",
      label: "目录分类",
      before: summarizeDirectoryCategory(previous?.directoryCategoryClassification),
      after: summarizeDirectoryCategory(next?.directoryCategoryClassification)
    });
  }
  if (!extraDetails.length) return base;
  return {
    ...base,
    type: "update",
    changedFields: [...base.changedFields, ...extraDetails.map((item) => item.field)],
    summary: [base.type === "unchanged" ? "" : base.summary, ...extraDetails.map((item) => item.label)].filter(Boolean).join("、"),
    details: [...base.details, ...extraDetails]
  };
}

function cloneWithoutFinancing(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value || null;
  const next = { ...value };
  delete next.financing;
  return next;
}

function summarizeFundingFacts(value = {}) {
  const events = Array.isArray(value?.canonicalEvents) ? value.canonicalEvents.length : 0;
  return `${events} 个融资事件；${value?.sourceRevision || "无修订号"}`;
}

function summarizeDirectoryCategory(value = {}) {
  const categories = Array.isArray(value?.categories) ? value.categories : [];
  return categories.map((item) => [item.level1, item.level2].filter(Boolean).join(" / ")).filter(Boolean).join("；") || "未分类";
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

module.exports = { buildUsCompanyVersionSnapshot, summarizeUsCompanyVersionDiff };
