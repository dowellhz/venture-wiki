"use strict";

const {
  COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");

const COMPANY_PROFILE_CORE_SECTIONS = COMPANY_DETAIL_CORE_SECTIONS;
const COMPANY_PROFILE_CORE_SECTION_SET = new Set(COMPANY_PROFILE_CORE_SECTIONS);

function ensureCompanyProfileSectionContract(sections = {}, coreSections) {
  const source = isPlainObject(sections) ? sections : {};
  const sectionSet = new Set(coreSections);
  const result = {};
  for (const section of coreSections) {
    result[section] = Object.prototype.hasOwnProperty.call(source, section)
      ? source[section]
      : "";
  }
  for (const [section, value] of Object.entries(source)) {
    if (!sectionSet.has(section)) result[section] = value;
  }
  return result;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  COMPANY_PROFILE_CORE_SECTIONS,
  COMPANY_PROFILE_CORE_SECTION_SET,
  ensureCompanyProfileSectionContract
};
