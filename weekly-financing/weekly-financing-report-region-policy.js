"use strict";

const SINGAPORE_DOMESTIC_REPORT_POLICY = "domestic_radar_singapore";
const REPORT_REGION_POLICY_VERSION = 1;

function applyWeeklyFinancingReportRegionPolicy(resolution = {}, context = {}) {
  if (!isDomesticRadarSingaporeCompany(resolution, context)) return resolution;
  return {
    ...resolution,
    region: "CN",
    reason: "国内融资雷达来源的新加坡总部公司按国内报告口径归类",
    reportPolicy: SINGAPORE_DOMESTIC_REPORT_POLICY,
    reportPolicyVersion: REPORT_REGION_POLICY_VERSION,
    legalRegion: resolution.region,
    legalCountryCode: resolution.countryCode || "SG",
    legalCountryName: resolution.countryName || "新加坡"
  };
}

function isDomesticRadarSingaporeCompany(resolution = {}, context = {}) {
  return Boolean(context.domesticRadarOrigin)
    && String(resolution.region || "").toUpperCase() === "OVERSEAS"
    && String(resolution.countryCode || "").toUpperCase() === "SG";
}

module.exports = {
  REPORT_REGION_POLICY_VERSION,
  SINGAPORE_DOMESTIC_REPORT_POLICY,
  applyWeeklyFinancingReportRegionPolicy
};
