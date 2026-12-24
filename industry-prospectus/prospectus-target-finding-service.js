"use strict";

const { clipDocumentText, singleLine } = require("../shared/document-analysis-utils.js");

const CATEGORIES = [
  "anonymous_entity_mapping",
  "named_person_biography",
  "numerical",
  "technical_attribution",
  "valuation",
  "unsupported_negative",
  "other"
];

function normalizeProspectusTargetFindings(value) {
  return (Array.isArray(value) ? value : []).map((finding) => ({
    severity: enumValue(finding?.severity, ["critical", "high", "medium", "low"], "high"),
    category: enumValue(finding?.category, CATEGORIES, "other"),
    code: singleLine(finding?.code || "fact_audit_finding").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 100),
    reportClaim: clipDocumentText(finding?.reportClaim || "", 900),
    reportMatch: clipDocumentText(finding?.reportMatch || "", 3000),
    evidenceBasis: singleLine(finding?.evidenceBasis),
    evidencePage: Number(finding?.evidencePage || 0),
    evidenceMatch: clipDocumentText(finding?.evidenceMatch || "", 1800),
    factIds: (Array.isArray(finding?.factIds) ? finding.factIds : []).map(singleLine).filter(Boolean).slice(0, 4),
    reportedValue: clipDocumentText(finding?.reportedValue || "", 200),
    expectedValue: clipDocumentText(finding?.expectedValue || "", 200),
    expectedUnit: singleLine(finding?.expectedUnit),
    period: singleLine(finding?.period),
    patch: finding?.patch && typeof finding.patch === "object" ? finding.patch : null,
    problem: clipDocumentText(finding?.problem || "", 900),
    requiredCorrection: clipDocumentText(finding?.requiredCorrection || "", 900)
  })).filter((finding) => finding.code).slice(0, 6);
}

function restrictProspectusAuditToTargets(audit = {}, targetFindings = []) {
  const targetCodes = new Set(normalizeProspectusTargetFindings(targetFindings).map((finding) => finding.code));
  const findings = (audit.findings || []).filter((finding) => targetCodes.has(finding.code));
  const blockingFindings = findings.filter((finding) => ["critical", "high"].includes(finding.severity));
  return { ...audit, ok: blockingFindings.length === 0, findings, blockingFindings };
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

module.exports = {
  normalizeProspectusTargetFindings,
  restrictProspectusAuditToTargets
};
