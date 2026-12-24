"use strict";

function isRadarQualityProfile(profile = "") {
  return ["financing_radar", "us_company_radar"].includes(String(profile || "").trim());
}

function buildFinding(severity, category, title, message) {
  return { severity, category, title, message };
}

function buildChange(field, reason) {
  return { field, reason };
}

function cloneEntry(entry = {}) {
  return JSON.parse(JSON.stringify(entry || {}));
}

function clean(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function getCompanyName(entry = {}) {
  return clean(entry.companyIntroData?.basicInfo?.公司名称 || entry.title || "");
}

module.exports = {
  buildChange,
  buildFinding,
  clean,
  cloneEntry,
  getCompanyName,
  isRadarQualityProfile
};
