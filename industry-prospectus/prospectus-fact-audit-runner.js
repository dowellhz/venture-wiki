"use strict";

const { inspectFatalGenerationFailure } = require("./prospectus-quality-decision-service.js");

async function auditPassingProspectusReport({
  analysisService,
  parsed,
  analysisReport,
  researchDossier,
  quality,
  targetFindings = []
} = {}, jobContext = {}) {
  if (inspectFatalGenerationFailure(analysisReport, quality)) return null;
  if (typeof analysisService?.auditProspectusAnalysis !== "function") {
    return buildUnavailableProspectusFactAudit("招股书事实审计服务未配置");
  }
  const result = await analysisService.auditProspectusAnalysis({
    metadata: parsed.metadata,
    parsedProspectus: parsed,
    draftReport: analysisReport,
    researchDossier,
    targetFindings
  }, jobContext);
  return result?.ok ? result.audit : buildUnavailableProspectusFactAudit(result?.error || "招股书事实审计执行失败");
}

function buildUnavailableProspectusFactAudit(reason) {
  const finding = {
    severity: "critical",
    code: "fact_audit_unavailable",
    reportClaim: "整份招股书解读",
    evidence: "事实审计未形成可解析的结构化结果",
    problem: `事实审计不可用：${String(reason || "未知错误")}`,
    requiredCorrection: "恢复事实审计服务并重新执行，禁止降级放行。"
  };
  return {
    ok: false,
    findings: [finding],
    blockingFindings: [finding],
    checked: [],
    limitations: [finding.problem],
    generation: { method: "fail_closed", status: "failed" }
  };
}

module.exports = {
  auditPassingProspectusReport,
  buildUnavailableProspectusFactAudit
};
