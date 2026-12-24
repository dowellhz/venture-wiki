"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assessProspectusFindingActionability,
  calculateRelativeDelta
} = require("../industry-prospectus/prospectus-finding-actionability-service.js");

test("numerical blocker is downgraded when its locator does not contain the reported value", () => {
  const reportMatch = "2024年供应商A采购额为31.26亿元";
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "numerical",
    reportMatch,
    reportedValue: "21.61亿元",
    problem: "存货金额不一致"
  }, { draftReport: reportMatch });

  assert.equal(result.finding.severity, "medium");
  assert.equal(result.finding.patch, null);
  assert.match(result.limitation, /未包含 reportedValue/u);
});

test("numerical blocker without a reported value is not allowed to block publication", () => {
  const reportMatch = "2024年存货金额需要复核";
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "numerical",
    reportMatch
  }, { draftReport: reportMatch });

  assert.equal(result.finding.severity, "medium");
  assert.match(result.limitation, /缺少 reportedValue/u);
});

test("material numerical error remains blocking when locator and value align", () => {
  const reportMatch = "公司2025年收入1,130.25亿元，折算约15.74亿美元";
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "numerical",
    reportMatch,
    reportedValue: "1,130.25亿元",
    expectedValue: "113.0248亿元"
  }, { draftReport: reportMatch });

  assert.equal(result.finding.severity, "high");
  assert.ok(result.finding.relativeDelta > 8);
});

test("rounding-only numerical difference becomes a warning", () => {
  const reportMatch = "2024年存货约为3,537百万元";
  const result = assessProspectusFindingActionability({
    severity: "high",
    category: "numerical",
    reportMatch,
    reportedValue: "3,537百万元",
    expectedValue: "3,537.351百万元"
  }, { draftReport: reportMatch });

  assert.equal(result.finding.severity, "medium");
  assert.ok(calculateRelativeDelta("3,537百万元", "3,537.351百万元") < 0.005);
  assert.match(result.limitation, /舍入容差/u);
});
