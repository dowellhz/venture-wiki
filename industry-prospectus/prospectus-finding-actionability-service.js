"use strict";

const { clipDocumentText } = require("../shared/document-analysis-utils.js");

const HIGH_SEVERITIES = new Set(["critical", "high"]);
const NUMERICAL_CATEGORIES = new Set(["numerical", "valuation"]);
const ROUNDING_TOLERANCE = 0.005;

function assessProspectusFindingActionability(finding = {}, { draftReport = "" } = {}) {
  const category = String(finding.category || "").trim().toLowerCase();
  const severity = String(finding.severity || "").trim().toLowerCase();
  if (HIGH_SEVERITIES.has(severity) && category === "external_provenance" && finding.claimRisk !== "high") {
    return downgrade(finding, "单一来源、较低来源等级或缺少多方验证不构成普通外部补充内容的发布阻断，已降为非阻断归因提示。");
  }
  if (!HIGH_SEVERITIES.has(severity) || !NUMERICAL_CATEGORIES.has(category)) {
    return { finding, limitation: "" };
  }
  const reportedValue = String(finding.reportedValue || "").trim();
  const reportMatch = String(finding.reportMatch || "").trim();
  if (!reportedValue) {
    return downgrade(finding, "数值 finding 缺少 reportedValue，无法验证或定点修复，已降为非阻断复审提示。");
  }
  if (!reportMatch.includes(reportedValue) || !String(draftReport || "").includes(reportMatch)) {
    return downgrade(finding, "数值 finding 的定位原文未包含 reportedValue，已降为非阻断复审提示。");
  }
  const relativeDelta = calculateRelativeDelta(reportedValue, finding.expectedValue);
  if (relativeDelta !== null && relativeDelta <= ROUNDING_TOLERANCE) {
    return downgrade(finding, `数值差异 ${(relativeDelta * 100).toFixed(3)}% 位于舍入容差内，已降为非阻断复审提示。`);
  }
  return { finding: { ...finding, relativeDelta }, limitation: "" };
}

function calculateRelativeDelta(reportedValue, expectedValue) {
  const reported = parseComparableNumber(reportedValue);
  const expected = parseComparableNumber(expectedValue);
  if (!reported || !expected || reported.unit !== expected.unit || expected.value === 0) return null;
  return Math.abs(reported.value - expected.value) / Math.abs(expected.value);
}

function parseComparableNumber(value) {
  const source = String(value || "").normalize("NFKC").replace(/,/gu, "");
  const match = source.match(/-?\d+(?:\.\d+)?/u);
  if (!match) return null;
  const number = Number(match[0]);
  if (!Number.isFinite(number)) return null;
  return { value: number, unit: normalizeUnit(source) };
}

function normalizeUnit(value) {
  if (/%/u.test(value)) return "percent";
  if (/亿元|億元/u.test(value)) return "hundred_million";
  if (/百万元|百萬/u.test(value)) return "million";
  if (/万元|萬元/u.test(value)) return "ten_thousand";
  return "scalar";
}

function downgrade(finding, limitation) {
  return {
    finding: {
      ...finding,
      severity: "medium",
      actionability: "unverified",
      actionabilityReason: clipDocumentText(limitation, 300),
      patch: null
    },
    limitation
  };
}

module.exports = {
  ROUNDING_TOLERANCE,
  assessProspectusFindingActionability,
  calculateRelativeDelta,
  parseComparableNumber
};
