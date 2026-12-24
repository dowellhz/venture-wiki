"use strict";

const {
  buildFundingText,
  buildUsCompanyFinancingRounds,
  cleanUsCompanyOptionalValue,
  formatDateOnly,
  formatFundingEvent,
  normalizeUsFundingRoundForCompanyFormatter
} = require("./profile-financing-section-builder.js");
const { resolveCandidateDecision } = require("./candidate-workflow-state-service.js");
const { US_COMPANY_DETAIL_CORE_SECTIONS } = require("../shared/company-detail-section-order.js");
const {
  resolveUsCompanyInvestmentField
} = require("./investment-field-service.js");

const BASIC_INFO_SECTION = "公司基本信息";
const CURRENT_FINANCING_SECTION = "本轮融资";
const FINANCING_HISTORY_SECTION = "融资历史";
const US_COMPANY_CORE_DETAIL_SECTIONS = US_COMPANY_DETAIL_CORE_SECTIONS;
const US_COMPANY_CORE_DETAIL_SECTION_SET = new Set(US_COMPANY_CORE_DETAIL_SECTIONS);
const US_COMPANY_DETAIL_INTRO_COVERED_SECTIONS = new Set([
  "一句话简介",
  BASIC_INFO_SECTION,
  "公司介绍",
  "公司简介",
  "CEO",
  "观点",
  "创始团队",
  "公司定位",
  "产品与服务",
  "技术与能力",
  "核心业务",
  "商业模式",
  "市场与行业",
  "投资领域",
  "行业地位",
  "客户与案例",
  "经营进展",
  "融资与股东",
  "US雷达核验问题",
  "资料核验问题"
]);

function buildUsCompanySections(company = {}) {
  const sections = removeCopiedProductSection(company.sections);
  const intro = company.descriptionZh || company.oneLinerZh || company.oneLinerEn || company.summary || "";
  if (intro && !sections["公司简介"]) sections["公司简介"] = intro;
  const positioning = company.oneLinerZh || "";
  if (positioning && !sections["公司定位"]) sections["公司定位"] = positioning;
  const investmentField = resolveUsCompanyInvestmentField(company);
  sections["投资领域"] = investmentField;
  if (sections["行业地位"] && !sections["市场与行业"]) sections["市场与行业"] = sections["行业地位"];
  const funding = buildFundingText(company);
  if (funding) {
    if (!sections[CURRENT_FINANCING_SECTION]) sections[CURRENT_FINANCING_SECTION] = funding;
    if (!sections[FINANCING_HISTORY_SECTION]) sections[FINANCING_HISTORY_SECTION] = funding;
  }
  const events = Array.isArray(company.canonicalFundingEvents) && company.canonicalFundingEvents.length
    ? company.canonicalFundingEvents
    : (Array.isArray(company.fundingEvents) ? company.fundingEvents : []);
  if (events.length && !sections[FINANCING_HISTORY_SECTION]) {
    sections[FINANCING_HISTORY_SECTION] = events.map(formatFundingEvent).filter(Boolean).join("\n") || sections[FINANCING_HISTORY_SECTION];
  }
  if (hasConfirmedShareholders(company) && !sections["股东信息"]) {
    sections["股东信息"] = `股东：${normalizeShareholderList(company.shareholders).join("、")}`;
  }
  const verificationIssues = buildVerificationIssues(company);
  if (verificationIssues.length && !sections["US雷达核验问题"]) sections["US雷达核验问题"] = verificationIssues.map((item, index) => `${index + 1}. ${item}`).join("\n");
  const risks = company.sections?.["风险与问题"] || company.risks || "";
  if (risks && !sections["风险与问题"]) sections["风险与问题"] = risks;
  for (const section of US_COMPANY_CORE_DETAIL_SECTIONS) {
    if (!Object.prototype.hasOwnProperty.call(sections, section)) sections[section] = "";
  }
  return cleanUsCompanySections(sections, { preserveSections: US_COMPANY_CORE_DETAIL_SECTION_SET });
}

function removeCopiedProductSection(sections = {}) {
  const next = { ...(sections || {}) };
  const coreBusiness = normalizeSectionComparisonText(next["核心业务"]);
  const products = normalizeSectionComparisonText(next["产品与服务"]);
  if (coreBusiness && products && coreBusiness === products) next["产品与服务"] = "";
  return next;
}

function normalizeSectionComparisonText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanUsCompanySections(sections = {}, { preserveSections = new Set() } = {}) {
  return Object.fromEntries(Object.entries(sections).filter(([title, value]) => {
    if (preserveSections.has(String(title || "").trim())) return true;
    return !isPlaceholderSectionValue(value);
  }));
}

function filterUsCompanyDetailSections(sections = {}) {
  return Object.fromEntries(Object.entries(cleanUsCompanySections(sections)).filter(([title]) => {
    return !US_COMPANY_DETAIL_INTRO_COVERED_SECTIONS.has(String(title || "").trim());
  }));
}

function isPlaceholderSectionValue(value) {
  if (!value) return false;
  const text = Array.isArray(value) ? value.join(" ") : String(value || "");
  const markers = [
    "当前来源未找到",
    "需补充材料或人工核验",
    "未找到与",
    "暂无可确认信息",
    "没有找到可确认信息"
  ];
  return markers.some((marker) => text.includes(marker));
}

function hasConfirmedShareholders(company = {}) {
  const shareholders = normalizeShareholderList(company.shareholders);
  if (!shareholders.length) return false;
  const evidence = Array.isArray(company.sourceEvidence) ? company.sourceEvidence : [];
  const confidence = Array.isArray(company.fieldConfidence) ? company.fieldConfidence : [];
  return evidence.some((item) => item.field === "shareholders")
    || confidence.some((item) => item.field === "shareholders" && Number(item.evidenceCount || 0) > 0);
}

function normalizeShareholderList(value) {
  const array = Array.isArray(value) ? value : String(value || "").split(/[,;、，]/);
  return Array.from(new Set(array.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 12);
}

function buildVerificationIssues(company = {}) {
  const issues = Array.isArray(company.verificationIssues)
    ? company.verificationIssues.map((item) => String(item?.message || item || "").trim()).filter(Boolean)
    : [];
  const summary = company.enrichmentSummary || {};
  const sourceCount = Number(summary.sourceCount || 0);
  if (sourceCount && sourceCount < 2) issues.push(`独立融资/新闻来源不足：当前 ${sourceCount} 个。`);
  const automationDecision = resolveCandidateDecision(company);
  if (automationDecision?.missing?.length) issues.push(`自动入库门禁：${automationDecision.missing.join("、")}。`);
  if (company.enrichmentError) issues.push(company.enrichmentError);
  return Array.from(new Set(issues.filter(Boolean)));
}

module.exports = {
  BASIC_INFO_SECTION,
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION,
  US_COMPANY_CORE_DETAIL_SECTIONS,
  buildFundingText,
  buildUsCompanySections,
  buildUsCompanyFinancingRounds,
  cleanUsCompanyOptionalValue,
  cleanUsCompanySections,
  filterUsCompanyDetailSections,
  formatDateOnly,
  hasConfirmedShareholders,
  isPlaceholderSectionValue,
  normalizeShareholderList,
  removeCopiedProductSection,
  resolveUsCompanyInvestmentField,
  normalizeUsFundingRoundForCompanyFormatter
};
