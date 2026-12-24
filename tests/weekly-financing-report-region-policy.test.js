"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SINGAPORE_DOMESTIC_REPORT_POLICY,
  applyWeeklyFinancingReportRegionPolicy
} = require("../weekly-financing/weekly-financing-report-region-policy.js");

test("weekly report policy maps domestic-radar Singapore companies to CN while preserving legal region", () => {
  const result = applyWeeklyFinancingReportRegionPolicy({
    region: "OVERSEAS",
    countryCode: "SG",
    countryName: "新加坡",
    confidence: "high",
    reason: "结构化总部/注册地字段显示海外归属",
    evidence: "新加坡"
  }, { domesticRadarOrigin: true });

  assert.equal(result.region, "CN");
  assert.equal(result.reportPolicy, SINGAPORE_DOMESTIC_REPORT_POLICY);
  assert.equal(result.legalRegion, "OVERSEAS");
  assert.equal(result.legalCountryCode, "SG");
  assert.equal(result.countryCode, "SG");
  assert.match(result.reason, /国内报告口径/);
});

test("weekly report policy keeps overseas-radar Singapore companies overseas", () => {
  const resolution = {
    region: "OVERSEAS",
    countryCode: "SG",
    countryName: "新加坡"
  };

  assert.equal(applyWeeklyFinancingReportRegionPolicy(resolution, {
    domesticRadarOrigin: false
  }), resolution);
});

test("weekly report policy does not alter non-Singapore regions", () => {
  const resolution = {
    region: "OVERSEAS",
    countryCode: "GB",
    countryName: "英国"
  };

  assert.equal(applyWeeklyFinancingReportRegionPolicy(resolution, {
    domesticRadarOrigin: true
  }), resolution);
});
