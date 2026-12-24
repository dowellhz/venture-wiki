"use strict";

const { createHash } = require("node:crypto");

const QUALITY_DECISION_OUTCOMES = new Set(["allowed", "bypassed", "blocked", "manual_review_required"]);

function createEntryQualityDecision({
  subjectType,
  subject,
  contentRevision = "",
  entryRevision = null,
  draftId = "",
  decision = {},
  actor = "质量门禁",
  decidedAt = new Date().toISOString()
} = {}) {
  const normalizedSubjectType = normalizeSubjectType(subjectType);
  const subjectId = requiredString(subject?.id, "subject.id");
  const revision = String(contentRevision || subject?.contentHash || buildEntryContentRevision(subject)).trim();
  const policyVersion = requiredString(decision.policyVersion, "decision.policyVersion");
  const outcome = requiredString(decision.outcome, "decision.outcome");
  if (!QUALITY_DECISION_OUTCOMES.has(outcome)) throw new Error(`unsupported quality decision outcome: ${outcome}`);
  const decidedAtIso = normalizeTimestamp(decidedAt, "decidedAt");
  const quality = decision.quality && typeof decision.quality === "object" ? decision.quality : {};
  const findings = normalizeFindings(quality.findings);
  const details = normalizeDetails(decision);
  const decisionFingerprint = createHash("sha256").update(stableStringify({
    outcome,
    gateDecision: decision.gateDecision || quality.status || "",
    qualityStatus: quality.status || "",
    qualityScore: Number.isFinite(Number(quality.score)) ? Number(quality.score) : null,
    findings,
    details
  })).digest("hex");
  const identity = `${normalizedSubjectType}:${subjectId}:${revision}:${policyVersion}:${decisionFingerprint}`;
  return Object.freeze({
    decisionId: `quality-decision-${createHash("sha256").update(identity).digest("hex")}`,
    subjectType: normalizedSubjectType,
    subjectId,
    contentRevision: revision,
    entryRevision: entryRevision === null ? null : nonNegativeInteger(entryRevision, "entryRevision"),
    draftId: String(draftId || (normalizedSubjectType === "draft" ? subjectId : "")),
    policyProfile: String(decision.profile || "default"),
    policyVersion,
    decisionFingerprint,
    outcome,
    gateDecision: String(decision.gateDecision || quality.status || ""),
    qualityStatus: String(quality.status || ""),
    qualityScore: Number.isFinite(Number(quality.score)) ? Number(quality.score) : null,
    findings,
    details,
    decidedBy: String(actor || "质量门禁"),
    decidedAt: decidedAtIso
  });
}

function buildEntryContentRevision(subject = {}) {
  const content = {
    title: subject.title || "",
    type: subject.type || "",
    summary: subject.summary || "",
    companyIntro: subject.companyIntro || "",
    companyIntroData: subject.companyIntroData || null,
    sections: subject.sections || {},
    formattedSections: subject.formattedSections || {},
    sourceIds: [...new Set((subject.sourceIds || []).map(String))].sort()
  };
  return `sha256:${createHash("sha256").update(stableStringify(content)).digest("hex")}`;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

function normalizeFindings(findings) {
  return (Array.isArray(findings) ? findings : []).slice(0, 100).map((finding = {}) => ({
    severity: String(finding.severity || ""),
    category: String(finding.category || ""),
    title: String(finding.title || "").slice(0, 500),
    message: String(finding.message || "").slice(0, 2000)
  }));
}

function normalizeDetails(decision = {}) {
  return {
    reason: String(decision.reason || "").slice(0, 2000),
    bypassRequested: Boolean(decision.bypassRequested),
    autoApproved: Boolean(decision.autoApproved),
    fatalBlocked: Boolean(decision.fatalBlocked),
    autoPublishBlocked: Boolean(decision.autoPublishBlocked),
    prospectusReviewStatus: String(decision.prospectusReviewStatus || "")
  };
}

function normalizeSubjectType(value) {
  const type = String(value || "").trim();
  if (!new Set(["draft", "entry"]).has(type)) throw new Error("subjectType must be draft or entry");
  return type;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function nonNegativeInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 0) throw new Error(`${label} must be a non-negative integer`);
  return normalized;
}

function normalizeTimestamp(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid timestamp`);
  return date.toISOString();
}

module.exports = {
  QUALITY_DECISION_OUTCOMES,
  buildEntryContentRevision,
  createEntryQualityDecision
};
