"use strict";

const { getLatestFinancingRound } = require("../shared-company/company-intro-financing.js");
const { cleanBasicInfoFieldValue } = require("../shared-company/company-intro-basic-info.js");

function buildCompanyDirectoryEntryProjection(entry = {}, options = {}) {
  const categories = Array.isArray(options.categories) ? options.categories : [];
  const primaryCategory = categories[0] || {};
  return {
    title: String(entry.title || "").trim(),
    entryStatus: String(entry.status || "").trim(),
    categoryLevel1: String(primaryCategory.level1 || "").trim(),
    categoryLevel2: String(primaryCategory.level2 || "").trim(),
    companyStage: resolveCompanyDirectoryStage(entry),
    sortKey: String(entry.ingestedAt || entry.updatedAt || "").trim(),
    listData: buildCompanyDirectoryListData(entry)
  };
}

function resolveCompanyDirectoryStage(entry = {}) {
  const directStage = cleanBasicInfoFieldValue("公司阶段",
    entry.companyIntroData?.basicInfo?.["公司阶段"]
      || entry.companyIntroData?.basicInfo?.fields?.["公司阶段"]
      || entry.sections?.公司阶段
      || "");
  if (directStage) return directStage;
  const rounds = Array.isArray(entry.companyIntroData?.financing?.rounds)
    ? entry.companyIntroData.financing.rounds
    : [];
  const latestRound = getLatestFinancingRound(rounds) || {};
  return cleanBasicInfoFieldValue("公司阶段",
    latestRound.round || latestRound.stage || latestRound.轮次 || "") || "未明确";
}

function buildCompanyDirectoryListData(entry = {}) {
  return {
    summary: String(entry.summary || ""),
    companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
    renderMode: String(entry.renderMode || ""),
    researchTemplate: String(entry.researchTemplate || ""),
    updatedAt: String(entry.updatedAt || ""),
    ingestedAt: String(entry.ingestedAt || ""),
    createdAt: String(entry.createdAt || "")
  };
}

module.exports = {
  buildCompanyDirectoryEntryProjection,
  buildCompanyDirectoryListData,
  resolveCompanyDirectoryStage
};
