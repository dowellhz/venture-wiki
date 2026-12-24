"use strict";

const { isPlaceholderOnlyText } = require("../shared/no-evidence-text.js");
const {
  COMPANY_PROFILE_CORE_SECTIONS,
  ensureCompanyProfileSectionContract
} = require("./company-profile-section-contract.js");

const PROFILE_SECTION_READERS = Object.freeze({
  公司简介: (profile) => fieldValue(profile.business?.introduction),
  公司定位: (profile) => fieldValue(profile.business?.positioning),
  投资领域: (profile) => (profile.business?.investmentFields || []).join(" / "),
  CEO: (profile) => fieldValue(profile.leadership?.ceo),
  创始团队: (profile) => (profile.leadership?.founders || []).map(fieldValue).filter(Boolean).join("、"),
  核心业务: (profile) => fieldValue(profile.business?.coreBusiness),
  产品与服务: (profile) => fieldValue(profile.business?.products),
  技术与产品壁垒: (profile) => fieldValue(Object(profile.business).technologyProductMoat),
  经营进展: (profile) => fieldValue(profile.business?.progress),
  商业模式: (profile) => fieldValue(profile.business?.businessModel),
  竞争格局与差异化: (profile) => fieldValue(Object(profile.assessment).competitionDifferentiation),
  财务与经营数据: (profile) => fieldValue(profile.financials?.narrative),
  风险与问题: (profile) => fieldValue(profile.assessment?.risks),
  观点: (profile) => fieldValue(profile.assessment?.opinion)
});

function projectCompanyProfileSections(profile = {}, sections = {}, options = {}) {
  const next = { ...(isPlainObject(sections) ? sections : {}) };
  const sectionContract = options.coreSections || COMPANY_PROFILE_CORE_SECTIONS;
  const allowedSections = new Set(sectionContract);
  const projectedFields = [];
  for (const [section, readValue] of Object.entries(PROFILE_SECTION_READERS)) {
    if (!allowedSections.has(section)) continue;
    if (hasSubstantiveSectionValue(next[section])) continue;
    const value = cleanText(readValue(profile));
    if (!value) continue;
    if (section === "产品与服务" && sameSectionText(value, next["核心业务"] || fieldValue(profile.business?.coreBusiness))) continue;
    next[section] = value;
    projectedFields.push(section);
  }
  return {
    sections: ensureCompanyProfileSectionContract(next, sectionContract),
    sourceRevision: profile.sourceRevision || "",
    projectedFields
  };
}

function fieldValue(field) {
  if (field && typeof field === "object" && !Array.isArray(field)) return cleanText(field.value);
  return cleanText(field);
}

function hasSubstantiveSectionValue(value) {
  const text = cleanText(value);
  return Boolean(text && !isProfilePlaceholderOnlyText(text));
}

function isProfilePlaceholderOnlyText(value = "") {
  const text = cleanText(value);
  return isPlaceholderOnlyText(text) || /^暂无可确认信息[。.]?$/.test(text);
}

function sameSectionText(left, right) {
  const normalize = (value) => cleanText(value).replace(/\s+/g, "").toLowerCase();
  const leftText = normalize(left);
  return Boolean(leftText && leftText === normalize(right));
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  PROFILE_SECTION_READERS,
  fieldValue,
  hasSubstantiveSectionValue,
  projectCompanyProfileSections,
  sameSectionText
};
