"use strict";

const {
  cleanText,
  collectSourceTitles,
  getEntryBasicInfo,
  getEntrySectionText
} = require("./common-utils.js");
const {
  classifyCompanyRegion,
  hasChinaCompanyEvidence,
  isLatinCompanyName
} = require("../shared/company-region-classifier.js");

function resolveCnCandidateRegion(candidate = {}, entry = null, relatedSources = [], { companyName = "", sourceUrls = [] } = {}) {
  const classified = classifyCompanyRegion(buildCandidateRegionInput(candidate, entry, relatedSources, { companyName }));
  const adapted = adaptClassifierRegion(classified);
  if (adapted.region) return adapted;
  if (looksLikeForeignFinancingCandidate({ candidate, companyName, sourceUrls, entry })) {
    return { region: "OTHER", confidence: "medium", reason: "英文公司名、美元融资且缺少中国公司归属证据" };
  }
  return { region: "CN", confidence: "low", reason: "中文融资雷达候选默认归属" };
}

function resolveEntryRegion(entry = {}, relatedSources = [], { defaultRegion = "CN" } = {}) {
  const classified = classifyCompanyRegion(buildEntryRegionInput(entry, relatedSources));
  const adapted = adaptClassifierRegion(classified);
  if (adapted.region) return adapted;
  return { region: defaultRegion, confidence: "low", reason: "入库来源默认归属" };
}

function buildCandidateRegionInput(candidate = {}, entry = null, relatedSources = [], { companyName = "" } = {}) {
  const basicInfo = entry?.companyIntroData?.basicInfo || entry?.formattedSections?.公司基本信息?.fields || {};
  return {
    companyName: companyName || candidate.companyName || candidate.name || candidate.title || entry?.title,
    country: candidate.country,
    companyCountry: candidate.companyCountry,
    nation: candidate.nation,
    headquarters: candidate.headquarters,
    headquarter: candidate.headquarter,
    headquartersLocation: candidate.headquartersLocation,
    registeredAddress: candidate.registeredAddress,
    address: candidate.address,
    location: candidate.location,
    basicInfo,
    summary: candidate.summary || entry?.summary,
    description: candidate.description || entry?.description,
    business: candidate.business || getEntrySectionText(entry, "产品与服务"),
    industry: candidate.industry,
    financingAmount: candidate.financingAmount || candidate.amount,
    investors: candidate.investors,
    evidenceTexts: [
      getEntrySectionText(entry, "公司基本信息"),
      getEntrySectionText(entry, "公司定位"),
      getEntrySectionText(entry, "公司简介")
    ],
    sourceTitles: collectSourceTitles(candidate, relatedSources)
  };
}

function buildEntryRegionInput(entry = {}, relatedSources = []) {
  const basicInfo = entry?.companyIntroData?.basicInfo || entry?.formattedSections?.公司基本信息?.fields || {};
  return {
    companyName: entry.title || entry.companyName || entry.name,
    headquarters: entry.companyIdentity?.headquarters || entry.companyProfile?.identity?.headquarters,
    basicInfo,
    summary: entry.summary,
    description: entry.description,
    business: entry.businessOverview || getEntrySectionText(entry, "产品与服务"),
    industry: entry.industry || getEntryBasicInfo(entry, "所属行业"),
    evidenceTexts: [
      getEntrySectionText(entry, "公司简介"),
      getEntrySectionText(entry, "公司基本信息"),
      getEntrySectionText(entry, "公司定位")
    ],
    sourceTitles: relatedSources.flatMap((source) => [source.title, source.sourceTitle].filter(Boolean))
  };
}

function adaptClassifierRegion(classified = {}) {
  if (classified.region === "CN") {
    return {
      region: "CN",
      confidence: classified.confidence || "medium",
      reason: classified.reason || "公司地区归属判断",
      countryCode: classified.countryCode || "CN",
      countryName: classified.countryName || "中国",
      evidence: classified.evidence || ""
    };
  }
  if (classified.region === "OVERSEAS") {
    return {
      region: "OVERSEAS",
      confidence: classified.confidence || "medium",
      reason: classified.reason || "公司地区归属判断",
      countryCode: classified.countryCode || "",
      countryName: classified.countryName || "",
      evidence: classified.evidence || ""
    };
  }
  return { region: "" };
}

function looksLikeForeignFinancingCandidate({ candidate = {}, companyName = "", sourceUrls = [], entry = null } = {}) {
  const name = cleanText(companyName || candidate.companyName || candidate.name || candidate.title);
  if (!isLatinCompanyName(name)) return false;
  const evidenceText = [
    name,
    candidate.financingAmount,
    candidate.amount,
    candidate.summary,
    candidate.description,
    candidate.industry,
    candidate.investors,
    entry?.title,
    entry?.summary,
    entry?.description,
    getEntryBasicInfo(entry, "总部地址"),
    getEntryBasicInfo(entry, "注册地")
  ].join(" ");
  if (hasChinaCompanyEvidence(evidenceText)) return false;
  if (!hasForeignCurrencyEvidence(evidenceText)) return false;
  return sourceUrls.some((url) => /(^|\.)itjuzi\.com\/investevent\//i.test(String(url || "")));
}

function hasForeignCurrencyEvidence(value = "") {
  return /\$|美元|USD|million|billion|欧元|EUR|€|加元|CAD|C\$|英镑|GBP|£/iu.test(String(value || ""));
}

module.exports = {
  classifyCompanyRegion,
  hasChinaCompanyEvidence,
  isLatinCompanyName,
  resolveCnCandidateRegion,
  resolveEntryRegion
};
