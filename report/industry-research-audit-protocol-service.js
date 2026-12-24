"use strict";

function buildIndustryResearchAuditProtocolRepairPrompt({
  basePrompt = "",
  previousValue = null
} = {}) {
  return [
    basePrompt,
    "上一次返回的 JSON 缺少可执行的 reportReview 协议。请重新执行审计并返回完整 JSON。",
    "reportReview.complete 必须是布尔值；reportReview.confidence 必须是 0 到 1 的数字；findings 和 factFindings 必须是数组。",
    "如果报告完整且没有事实阻断，必须返回 reportReview.complete=true、findings=[]、factFindings=[]，不得省略 reportReview。",
    `上一次返回：${clipJson(previousValue, 6000)}`
  ].join("\n");
}

function hasExecutableIndustryResearchAuditProtocol(payload, report = "") {
  if (!String(report || "").trim()) return true;
  const review = payload?.reportReview;
  if (!review || typeof review !== "object" || typeof review.complete !== "boolean") return false;
  return normalizeReportIntegrity(review, report).available !== false;
}

function normalizeReportIntegrity(value = {}, report = "", minConfidence = 0.75) {
  if (!report) {
    return { available: true, skipped: true, complete: true, blocking: false, confidence: 1, findings: [] };
  }
  if (!value || typeof value !== "object" || typeof value.complete !== "boolean") {
    return {
      available: false,
      skipped: false,
      complete: false,
      blocking: true,
      confidence: 0,
      findings: [],
      reason: "模型未返回可执行的报告完整性判断"
    };
  }
  const confidence = clampConfidence(value.confidence);
  const findings = (Array.isArray(value.findings) ? value.findings : [])
    .map((item) => normalizeIntegrityFinding(item, report))
    .filter(Boolean)
    .slice(0, 12);
  const protocolInvalid = value.complete === false && !findings.length;
  return {
    available: !protocolInvalid,
    skipped: false,
    complete: value.complete === true && !findings.length,
    blocking: protocolInvalid || (value.complete === false && confidence >= minConfidence && findings.length > 0),
    confidence,
    findings,
    reason: protocolInvalid ? "报告完整性判断缺少可回溯原文" : ""
  };
}

function normalizeIntegrityFinding(item = {}, report = "") {
  const allowedCodes = new Set(["truncated_section", "empty_section", "broken_transition"]);
  const code = String(item.code || "").trim();
  const quote = String(item.quote || "").trim();
  if (!allowedCodes.has(code) || !quote || quote.length > 400 || !String(report).includes(quote)) return null;
  return {
    code,
    section: clip(item.section, 160),
    quote,
    reason: clip(item.reason, 400)
  };
}

function clipJson(value, maxLength) {
  try {
    const text = JSON.stringify(value ?? null);
    return text.length > maxLength ? text.slice(0, maxLength) : text;
  } catch {
    return "null";
  }
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function clip(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = {
  buildIndustryResearchAuditProtocolRepairPrompt,
  hasExecutableIndustryResearchAuditProtocol,
  normalizeReportIntegrity
};
