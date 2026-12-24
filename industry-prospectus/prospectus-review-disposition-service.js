"use strict";

const { hashDocumentValue, normalizeDocumentText } = require("../shared/document-analysis-utils.js");
const { inspectProspectusAnalysisQuality } = require("./prospectus-analysis-quality-service.js");
const {
  SYSTEMIC_AUDIT_CODES,
  decideProspectusQuality,
  inspectFatalGenerationFailure
} = require("./prospectus-quality-decision-service.js");

function assessProspectusReviewDisposition({ report = "", quality = {}, factAudit = null, repairExhausted = true } = {}) {
  const reportHash = hashDocumentValue(normalizeDocumentText(report), "prospectus_report");
  const qualityDecision = decideProspectusQuality({ report, quality, factAudit, repairExhausted });
  if (qualityDecision.generationFailed) {
    return buildDisposition("generation_failed", qualityDecision.blockingFindings[0]?.message, { quality, factAudit, qualityDecision, reportHash });
  }
  if (qualityDecision.approvalBlocked) {
    const blockingReasons = qualityDecision.blockingFindings.map((item) => item.message);
    return buildDisposition("approval_blocked", blockingReasons[0], { quality, factAudit, qualityDecision, blockingReasons, reportHash });
  }
  const warnings = qualityDecision.warnings;
  return buildDisposition(warnings.length ? "warning" : "ready", warnings[0] || "质量与事实审计已通过", { quality, factAudit, qualityDecision, warnings, reportHash });
}

function evaluateProspectusPublication({ draft = {}, report = "" } = {}) {
  if (!isProspectusDraft(draft)) return { applies: false, blocked: false, reasons: [] };
  const currentReport = normalizeDocumentText(report || draft.companyIntro);
  const researchPlan = draft.researchPlan && typeof draft.researchPlan === "object" ? draft.researchPlan : {};
  const data = draft.data && typeof draft.data === "object" ? draft.data : {};
  const dossier = researchPlan.researchDossier || data.researchDossier || null;
  const factAudit = researchPlan.factAudit || data.factAudit || null;
  const generation = researchPlan.generation || data.generation || {};
  const quality = inspectProspectusAnalysisQuality(currentReport, { researchDossier: dossier, generation });
  const activeFactAudit = resolveActiveFactAudit(factAudit, currentReport);
  const disposition = assessProspectusReviewDisposition({ report: currentReport, quality, factAudit: activeFactAudit });
  return {
    applies: true,
    blocked: disposition.approvalBlocked,
    reasons: disposition.blockingReasons,
    disposition,
    quality,
    factAudit: activeFactAudit
  };
}

function collectWarnings({ quality = {}, factAudit = null } = {}) {
  return Array.from(new Set([
    ...(Array.isArray(quality?.warnings) ? quality.warnings : []),
    ...(Array.isArray(factAudit?.findings) ? factAudit.findings : [])
      .filter((finding) => ["medium", "low"].includes(finding?.severity))
      .map((finding) => String(finding?.problem || finding?.reportClaim || ""))
  ].filter(Boolean)));
}

function resolveActiveFactAudit(factAudit, report) {
  if (!factAudit || typeof factAudit !== "object") return null;
  const originalBlockingFindings = Array.isArray(factAudit.blockingFindings) ? factAudit.blockingFindings : [];
  const blockingFindings = originalBlockingFindings
    .filter((finding) => isFindingStillActive(finding, report));
  return {
    ...factAudit,
    ok: Boolean(factAudit.ok) || (originalBlockingFindings.length > 0 && blockingFindings.length === 0),
    blockingFindings
  };
}

function shouldAttemptProspectusRepair({ quality = {}, factAudit = null } = {}) {
  if (/^结构化尽调/u.test(String(quality.reason || ""))) return false;
  if (!factAudit) return Array.isArray(quality.repairFindings) && quality.repairFindings.length > 0;
  const blockers = Array.isArray(factAudit.blockingFindings) ? factAudit.blockingFindings : [];
  if (!blockers.length) return Array.isArray(quality.repairFindings) && quality.repairFindings.length > 0;
  return blockers.some((finding) => !SYSTEMIC_AUDIT_CODES.has(String(finding?.code || "").trim().toLowerCase()));
}

function isFindingStillActive(finding = {}, report = "") {
  const code = String(finding.code || "").trim().toLowerCase();
  if (SYSTEMIC_AUDIT_CODES.has(code)) return true;
  const match = String(finding.reportMatch || "").trim();
  return !match || String(report || "").includes(match);
}

function isProspectusDraft(draft = {}) {
  return draft.researchTemplate === "prospectus_analysis"
    || draft.researchPlan?.template === "prospectus_analysis"
    || draft.data?.contentType === "prospectus_analysis";
}

function buildDisposition(status, reason, values = {}) {
  const blockingReasons = values.blockingReasons || (status === "approval_blocked" || status === "generation_failed" ? [reason] : []);
  return {
    status,
    draftable: status !== "generation_failed",
    approvalBlocked: status !== "ready" && status !== "warning",
    reason,
    blockingReasons,
    warnings: values.warnings || collectWarnings(values),
    factAuditStatus: values.factAudit ? (values.factAudit.ok ? "passed" : "findings") : "not_run",
    qualityDecision: values.qualityDecision || null,
    reportHash: values.reportHash || ""
  };
}

module.exports = {
  SYSTEMIC_AUDIT_CODES,
  assessProspectusReviewDisposition,
  evaluateProspectusPublication,
  inspectFatalGenerationFailure,
  isProspectusDraft,
  resolveActiveFactAudit,
  shouldAttemptProspectusRepair
};
