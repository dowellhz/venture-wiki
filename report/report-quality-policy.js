"use strict";

const QUALITY_PROFILES = {
  industry_publish: {
    key: "industry_publish",
    strict: true,
    legacyWarningOnly: false
  },
  paper_publish: {
    key: "paper_publish",
    strict: true,
    legacyWarningOnly: false
  },
  prospectus_publish: {
    key: "prospectus_publish",
    strict: true,
    legacyWarningOnly: false
  },
  layout_repair: {
    key: "layout_repair",
    strict: false,
    legacyWarningOnly: true
  },
  legacy_hydration: {
    key: "legacy_hydration",
    strict: false,
    legacyWarningOnly: true
  }
};

class ReportQualityError extends Error {
  constructor(subject = "报告", quality = {}) {
    super(`${subject}质量不足：${quality.reason || "未通过质量门禁"}`);
    this.name = "ReportQualityError";
    this.code = "REPORT_QUALITY_REJECTED";
    this.quality = quality;
  }
}

function resolveReportQualityProfile(value = "") {
  const key = String(value || "").trim();
  return QUALITY_PROFILES[key] || QUALITY_PROFILES.industry_publish;
}

function qualityProfileFromEntry(entry = {}) {
  const explicit = entry.qualityProfile || entry.reportQualityProfile || entry.data?.reportQualityProfile || entry.researchPlan?.qualityProfile;
  if (explicit) return resolveReportQualityProfile(explicit).key;
  const template = String(entry.researchTemplate || entry.researchPlan?.template || "").trim();
  if (template === "paper_analysis") return "paper_publish";
  if (template === "prospectus_analysis") return "prospectus_publish";
  return "industry_publish";
}

function shouldBlockReportWrite(quality = {}) {
  const profile = resolveReportQualityProfile(quality.profile);
  return profile.strict && quality.ok === false;
}

module.exports = {
  QUALITY_PROFILES,
  ReportQualityError,
  resolveReportQualityProfile,
  qualityProfileFromEntry,
  shouldBlockReportWrite
};
