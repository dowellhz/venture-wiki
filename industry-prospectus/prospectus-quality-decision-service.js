"use strict";

const { normalizeDocumentText } = require("../shared/document-analysis-utils.js");
const { parseProspectusMarkdownDocument } = require("./prospectus-markdown-document-service.js");

const SYSTEMIC_AUDIT_CODES = new Set(["fact_audit_unavailable", "fact_audit_inconclusive"]);
const SEVERITY_RANK = Object.freeze({ ready: 0, warning: 1, repairable: 2, fatal: 3 });

function decideProspectusQuality({ report = "", quality = {}, factAudit = null, repairExhausted = false } = {}) {
  const text = normalizeDocumentText(report);
  const generationFailure = inspectFatalGenerationFailure(text, quality);
  if (generationFailure) {
    return buildDecision([finding("fatal", "generation_not_reviewable", generationFailure, "generation")], { generationFailed: true });
  }
  const findings = [];
  if (!quality?.ok) {
    const qualityFindings = Array.isArray(quality.findings) && quality.findings.length
      ? quality.findings
      : [{ code: "report_quality_gap", reason: quality?.reason || "结构质量检查未通过", severity: "repairable" }];
    for (const item of qualityFindings) {
      const severity = resolveQualitySeverity(item, repairExhausted);
      findings.push(finding(severity, item.code || "report_quality_gap", item.reason || quality?.reason, "report_quality", item));
    }
  }
  findings.push(...classifyFactAudit(factAudit));
  const representedMessages = new Set(findings.map((item) => item.message));
  for (const warning of collectWarnings({ quality, factAudit })) {
    if (!representedMessages.has(warning)) findings.push(finding("warning", "quality_warning", warning, "quality_warning"));
  }
  return buildDecision(dedupeFindings(findings));
}

function resolveQualitySeverity(item = {}, repairExhausted = false) {
  if (item.severity === "fatal" || item.severity === "warning") return item.severity;
  if (!repairExhausted) return "repairable";
  return item.blockingAfterRepair ? "fatal" : "warning";
}

function inspectFatalGenerationFailure(text, quality = {}) {
  const source = String(text || "");
  if (!source.trim()) return "模型未生成可审核正文";
  if (source.length < 500) return "生成正文严重不足，无法形成可审核草稿";
  const headingCount = parseProspectusMarkdownDocument(source).headings.length;
  const missingCount = Array.isArray(quality.missingSections) ? quality.missingSections.length : 0;
  if (source.length < 1200 && (headingCount < 3 || missingCount >= 8)) return "生成正文疑似严重截断，无法形成可审核草稿";
  return "";
}

function classifyFactAudit(factAudit) {
  if (!factAudit) return [finding("fatal", "fact_audit_not_run", "事实审计尚未完成", "fact_audit")];
  const findings = [];
  for (const item of Array.isArray(factAudit.blockingFindings) ? factAudit.blockingFindings : []) {
    const code = String(item?.code || "fact_conflict").trim().toLowerCase();
    const severity = String(item?.severity || "").trim().toLowerCase();
    findings.push(finding(
      SYSTEMIC_AUDIT_CODES.has(code) || ["critical", "high", ""].includes(severity) ? "fatal" : "warning",
      code,
      String(item?.problem || item?.reportClaim || code),
      "fact_audit",
      item
    ));
  }
  if (factAudit.ok === false && !findings.length) {
    findings.push(finding("fatal", "fact_audit_inconclusive", "事实审计未形成可执行的局部问题", "fact_audit"));
  }
  return findings;
}

function collectWarnings({ quality = {}, factAudit = null } = {}) {
  return Array.from(new Set([
    ...(Array.isArray(quality?.warnings) ? quality.warnings : []),
    ...(Array.isArray(factAudit?.findings) ? factAudit.findings : [])
      .filter((item) => ["medium", "low"].includes(item?.severity))
      .map((item) => String(item?.problem || item?.reportClaim || ""))
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

function buildDecision(findings = [], options = {}) {
  const severity = findings.reduce((highest, item) => SEVERITY_RANK[item.severity] > SEVERITY_RANK[highest] ? item.severity : highest, "ready");
  const blockingFindings = findings.filter((item) => item.severity === "fatal");
  return {
    severity,
    generationFailed: Boolean(options.generationFailed),
    approvalBlocked: blockingFindings.length > 0,
    findings,
    blockingFindings,
    repairableFindings: findings.filter((item) => item.severity === "repairable"),
    warnings: findings.filter((item) => item.severity === "warning").map((item) => item.message),
    counts: Object.fromEntries(["fatal", "repairable", "warning"].map((key) => [key, findings.filter((item) => item.severity === key).length]))
  };
}

function finding(severity, code, message, source, detail = null) {
  return { severity, code, message, source, ...(detail ? { detail } : {}) };
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((item) => {
    const key = `${item.severity}:${item.code}:${item.message}`;
    return !seen.has(key) && seen.add(key);
  });
}

module.exports = {
  SYSTEMIC_AUDIT_CODES,
  decideProspectusQuality,
  inspectFatalGenerationFailure
};
