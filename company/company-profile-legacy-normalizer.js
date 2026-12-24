"use strict";

const {
  normalizeCompanyAliases
} = require("./model/company-alias-utils.js");
const { areJsonValuesEqual } = require("../shared/json-value-equality.js");

const COMPANY_PROFILE_CODES = Object.freeze({
  INTRO_DATA_INVALID: "company_profile.intro_data_invalid",
  BASIC_INFO_CONTAINER_MISSING: "company_profile.basic_info_container_missing",
  COMPANY_ALIASES_INVALID: "company_profile.company_aliases_invalid",
  ALIASES_INVALID: "company_profile.aliases_invalid",
  BASIC_INFO_COMPANY_NAME_MISSING: "company_profile.basic_info_company_name_missing",
  COMPANY_NAME_EVIDENCE_STALE: "company_profile.company_name_evidence_stale"
});

function normalizeCompanyProfileEntry(entry = {}, context = {}) {
  if (!entry || entry.type !== "公司") return { value: entry, patch: {}, repairs: [], issues: [] };
  const patch = {};
  const repairs = [];
  const issues = [];

  if (entry.companyIntroData !== undefined && (!entry.companyIntroData || typeof entry.companyIntroData !== "object" || Array.isArray(entry.companyIntroData))) {
    issues.push(issue(COMPANY_PROFILE_CODES.INTRO_DATA_INVALID, "blocking", "companyIntroData", "companyIntroData must be an object."));
  } else {
    const data = { ...(entry.companyIntroData || {}) };
    const basicInfo = data.basicInfo && typeof data.basicInfo === "object" && !Array.isArray(data.basicInfo)
      ? { ...data.basicInfo }
      : {};
    if (!data.basicInfo || typeof data.basicInfo !== "object" || Array.isArray(data.basicInfo)) {
      data.basicInfo = basicInfo;
      patch.companyIntroData = data;
      repairs.push(repair(COMPANY_PROFILE_CODES.BASIC_INFO_CONTAINER_MISSING, "companyIntroData.basicInfo", entry.companyIntroData?.basicInfo || null, basicInfo));
    }
    if (!String(basicInfo.公司名称 || "").trim() && entry.title) {
      basicInfo.公司名称 = entry.title;
      data.basicInfo = basicInfo;
      patch.companyIntroData = data;
      repairs.push(repair(COMPANY_PROFILE_CODES.BASIC_INFO_COMPANY_NAME_MISSING, "companyIntroData.basicInfo.公司名称", "", entry.title));
    }
  }

  if (!Array.isArray(entry.companyAliases)) {
    const nextAliases = normalizeCompanyAliases(entry.companyAliases || "");
    patch.companyAliases = nextAliases;
    repairs.push(repair(COMPANY_PROFILE_CODES.COMPANY_ALIASES_INVALID, "companyAliases", entry.companyAliases || "", nextAliases));
  }

  if (entry.aliases !== undefined && !Array.isArray(entry.aliases)) {
    patch.aliases = normalizeCompanyAliases(entry.aliases || "");
    repairs.push(repair(COMPANY_PROFILE_CODES.ALIASES_INVALID, "aliases", entry.aliases || "", patch.aliases));
  }

  const refreshedFieldEvidence = context.refreshedFieldEvidence;
  if (Array.isArray(refreshedFieldEvidence) && !areJsonValuesEqual(entry.fieldEvidence || [], refreshedFieldEvidence)) {
    patch.fieldEvidence = refreshedFieldEvidence;
    repairs.push(repair(COMPANY_PROFILE_CODES.COMPANY_NAME_EVIDENCE_STALE, "fieldEvidence", entry.fieldEvidence || [], refreshedFieldEvidence));
  }

  return { value: { ...entry, ...patch }, patch, repairs, issues };
}

function repair(code, path, before, after) {
  return { code, severity: "repairable", path, before, after, source: "company-profile", message: code };
}

function issue(code, severity, path, message, source = "company-profile") {
  return { code, severity, path, message, source };
}

module.exports = {
  COMPANY_PROFILE_CODES,
  normalizeCompanyProfileEntry
};
