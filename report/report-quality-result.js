"use strict";

function createReportQualityResult({
  ok = true,
  profile = "industry_publish",
  findings = [],
  presentSections = []
} = {}) {
  const normalizedFindings = normalizeFindings(findings);
  const blockingFindings = normalizedFindings.filter((finding) => finding.severity === "error");
  return {
    ok: Boolean(ok) && blockingFindings.length === 0,
    profile,
    findings: normalizedFindings,
    presentSections,
    reason: blockingFindings[0]?.message || normalizedFindings[0]?.message || "",
    legacyWarnings: normalizedFindings.filter((finding) => finding.severity === "warn" && finding.legacy === true)
  };
}

function finding(code, message, { severity = "error", legacy = false } = {}) {
  return {
    code,
    message,
    severity,
    legacy
  };
}

function normalizeFindings(findings = []) {
  return (Array.isArray(findings) ? findings : [])
    .map((item) => item && typeof item === "object" ? {
      code: String(item.code || "report_quality_issue"),
      message: String(item.message || item.reason || item.code || "报告质量问题"),
      severity: normalizeSeverity(item.severity),
      legacy: item.legacy === true
    } : null)
    .filter(Boolean);
}

function normalizeSeverity(value) {
  const severity = String(value || "").trim();
  return ["error", "warn", "info"].includes(severity) ? severity : "error";
}

module.exports = {
  createReportQualityResult,
  finding
};
