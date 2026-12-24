"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");

const QUALITY_DECISION_CONTRACT_VERSION = 1;

function createCompanyAuditInput({ entry = {}, sources = [], profile = "", policyVersion = "" } = {}) {
  const subject = qualityDecisionSubject(entry);
  return Object.freeze({
    contractVersion: QUALITY_DECISION_CONTRACT_VERSION,
    subject,
    subjectRevision: qualityContentRevision(subject),
    profile: String(profile || entry.qualityProfile || "default"),
    policyVersion: String(policyVersion || ""),
    sources: Object.freeze((Array.isArray(sources) ? sources : [])
      .map(auditSourceDescriptor)
      .sort((left, right) => left.id.localeCompare(right.id) || left.contentRevision.localeCompare(right.contentRevision)))
  });
}

function createQualityFinding({ code = "", severity = "warning", message = "", blocking = false, target = "", repair = null } = {}) {
  const normalizedSeverity = normalizeSeverity(severity);
  return Object.freeze({
    code: String(code || "unknown"),
    severity: normalizedSeverity,
    message: String(message || ""),
    blocking: Boolean(blocking || normalizedSeverity === "critical" || normalizedSeverity === "high"),
    target: String(target || ""),
    repair: repair && typeof repair === "object" ? Object.freeze({ ...repair }) : null
  });
}

function createQualityDecision({ subject, subjectRevision = "", policyVersion = "", profile = "default", outcome = "blocked", findings = [], warnings = [], repairPlan = null, metadata = {} } = {}) {
  const normalizedSubject = qualityDecisionSubject(subject || {});
  const revision = String(subjectRevision || qualityContentRevision(normalizedSubject));
  const normalizedFindings = findings.map(normalizeFinding);
  return Object.freeze({
    contractVersion: QUALITY_DECISION_CONTRACT_VERSION,
    subjectRevision: revision,
    policyVersion: String(policyVersion || ""),
    profile: String(profile || "default"),
    outcome: String(outcome || "blocked"),
    blockingFindings: Object.freeze(normalizedFindings.filter((finding) => finding.blocking)),
    warnings: Object.freeze([...normalizedFindings.filter((finding) => !finding.blocking), ...warnings.map(normalizeFinding)]),
    repairPlan: repairPlan && typeof repairPlan === "object" ? Object.freeze({ ...repairPlan }) : null,
    metadata: Object.freeze({ ...metadata })
  });
}

function verifyQualityDecisionRevision(decision, subject) {
  if (!decision?.subjectRevision) return Result.fail("quality decision is not revision-bound", { code: "quality_revision_missing" });
  const actualRevision = qualityContentRevision(subject);
  if (decision.subjectRevision !== actualRevision) {
    return Result.fail("quality decision subject revision is stale", {
      code: "quality_revision_conflict",
      expectedRevision: decision.subjectRevision,
      actualRevision
    });
  }
  return Result.ok({ subjectRevision: actualRevision });
}

function qualityContentRevision(subject = {}) {
  const { id: _identity, ...content } = qualityDecisionSubject(subject);
  return createHash("sha256").update(stableSerialize(content)).digest("hex");
}

function qualityDecisionSubject(value = {}) {
  return {
    id: String(value.id || ""),
    title: String(value.title || ""),
    type: String(value.type || ""),
    summary: String(value.summary || ""),
    companyIntro: String(value.companyIntro || ""),
    companyIntroData: clonePlain(value.companyIntroData || {}),
    sections: clonePlain(value.sections || {}),
    formattedSections: clonePlain(value.formattedSections || {}),
    fieldEvidence: clonePlain(value.fieldEvidence || []),
    sourceIds: [...new Set((value.sourceIds || []).map((item) => String(item || "")).filter(Boolean))].sort()
  };
}

function auditSourceDescriptor(source = {}) {
  return Object.freeze({
    id: String(source.id || ""),
    type: String(source.type || source.sourceType || ""),
    url: String(source.url || ""),
    contentRevision: String(source.contentHash || source.updatedAt || "")
  });
}

function normalizeFinding(value = {}) {
  return createQualityFinding({
    code: value.code || value.category,
    severity: value.severity,
    message: value.message || value.reason || value.title,
    blocking: value.blocking ?? value.severity === "error",
    target: value.target || value.field || value.section,
    repair: value.repair
  });
}

function normalizeSeverity(value) {
  const severity = String(value || "warning").toLowerCase();
  if (severity === "error") return "high";
  if (["critical", "high", "medium", "low", "warning", "info"].includes(severity)) return severity;
  if (severity === "warn") return "warning";
  return "warning";
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function clonePlain(value) {
  if (value == null) return value;
  return structuredClone(value);
}

module.exports = {
  QUALITY_DECISION_CONTRACT_VERSION,
  createCompanyAuditInput,
  createQualityDecision,
  createQualityFinding,
  qualityContentRevision,
  qualityDecisionSubject,
  verifyQualityDecisionRevision
};
