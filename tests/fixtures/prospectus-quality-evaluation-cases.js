"use strict";

const reviewableReport = `# 30秒结论\n\n${"可审核的招股书事实、分析与证据。".repeat(180)}`;

module.exports = [
  {
    name: "fully audited report",
    input: { report: reviewableReport, quality: { ok: true, warnings: [] }, factAudit: { ok: true, findings: [], blockingFindings: [] }, repairExhausted: true },
    expectedSeverity: "ready",
    approvalBlocked: false
  },
  {
    name: "reviewable report with presentation gap",
    input: { report: reviewableReport, quality: { ok: false, reason: "缺少核心矛盾" }, factAudit: { ok: true, findings: [], blockingFindings: [] }, repairExhausted: true },
    expectedSeverity: "warning",
    approvalBlocked: false
  },
  {
    name: "audit infrastructure unavailable",
    input: { report: reviewableReport, quality: { ok: true }, factAudit: { ok: false, blockingFindings: [{ code: "fact_audit_unavailable", problem: "审计服务超时" }] }, repairExhausted: true },
    expectedSeverity: "fatal",
    approvalBlocked: true
  },
  {
    name: "localized factual contradiction",
    input: { report: reviewableReport, quality: { ok: false, reason: "事实审计未通过" }, factAudit: { ok: false, blockingFindings: [{ code: "revenue_conflict", severity: "high", problem: "收入数字冲突" }] }, repairExhausted: true },
    expectedSeverity: "fatal",
    approvalBlocked: true
  },
  {
    name: "truncated model output",
    input: { report: "未完成", quality: { ok: false, reason: "正文过短" }, factAudit: null, repairExhausted: true },
    expectedSeverity: "fatal",
    approvalBlocked: true,
    generationFailed: true
  }
];
