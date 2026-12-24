"use strict";

const { inspectUnicodeContent } = require("../shared/unicode-content-integrity.js");

function industryResearchBlockingReasons({
  ...input
} = {}) {
  return industryResearchPublicationDecision(input).blockingReasons;
}

function industryResearchPublicationDecision({
  seedPages = [],
  publicPages = [],
  missingStructuredResearch = false,
  repair = {},
  quality = {},
  reportIntegrity = {},
  relevanceError = "",
  sectionCoverage = null,
  factFindings = []
} = {}) {
  const blockingReasons = [];
  const warnings = [];
  if (!publicPages.length) warnings.push("未抓取到可核验来源，正文中的确定性事实应按风险等级降级或标记待核验");
  if (relevanceError) warnings.push(`来源补充或相关性检查不可用：${relevanceError}`);
  if (missingStructuredResearch && !seedPages.length && !repair.ok) warnings.push(repair.error
    ? `结构化研究缺失且自动修复失败：${repair.error}`
    : "Open Deep Research 未执行成功的结构化研究任务");
  if (reportIntegrity.blocking) {
    blockingReasons.push(reportIntegrity.reason
      || reportIntegrity.findings?.[0]?.reason
      || "报告存在高置信度的章节截断或不完整内容");
  }
  if (!quality.ok) blockingReasons.push(quality.reason || "报告未通过结构质量检查");
  for (const finding of Array.isArray(factFindings) ? factFindings : []) {
    const severity = String(finding?.severity || "").toLowerCase();
    const reason = finding?.reason || finding?.message || finding?.code || "事实审计提示";
    if ((severity === "critical" || severity === "high") && finding?.resolved !== true) {
      blockingReasons.push(reason);
    } else {
      warnings.push(reason);
    }
  }
  const uncovered = Array.isArray(sectionCoverage?.sections)
    ? sectionCoverage.sections.filter((section) => !section.covered)
    : [];
  if (uncovered.length) {
    warnings.push(`仍有 ${uncovered.length} 个研究章节缺少已归属来源：${uncovered.slice(0, 5).map((item) => item.title || item.sectionId).join("、")}`);
  }
  return {
    autoPublishEligible: blockingReasons.length === 0,
    blockingReasons: dedupe(blockingReasons),
    warnings: dedupe(warnings)
  };
}

function normalizedReportIntegrity(value, report = "") {
  const normalized = value && typeof value === "object"
    ? value
    : {
        available: false,
        skipped: !String(report || "").trim(),
        complete: false,
        blocking: false,
        confidence: 0,
        findings: [],
        reason: "行业研究报告完整性检查不可用，已由确定性结构检查兜底"
      };
  return mergeUnicodeIntegrity(normalized, report);
}

function mergeUnicodeIntegrity(reportIntegrity = {}, report = "") {
  const unicodeIntegrity = inspectUnicodeContent(report);
  if (unicodeIntegrity.ok) return reportIntegrity;
  const findings = [
    ...(Array.isArray(reportIntegrity.findings) ? reportIntegrity.findings : []),
    {
      code: "corrupted_unicode",
      section: "报告正文",
      quote: unicodeIntegrity.excerpts[0] || "",
      reason: unicodeIntegrityReason(unicodeIntegrity)
    }
  ];
  return {
    ...reportIntegrity,
    available: true,
    skipped: false,
    complete: false,
    blocking: true,
    confidence: 1,
    findings,
    reason: unicodeIntegrityReason(unicodeIntegrity),
    unicodeIntegrity
  };
}

function unicodeIntegrityReason(value = {}) {
  const details = [];
  if (value.replacementCharacterCount) {
    details.push(`${value.replacementCharacterCount} 个 Unicode 替换字符`);
  }
  if (value.unpairedSurrogateCount) {
    details.push(`${value.unpairedSurrogateCount} 个未配对代理字符`);
  }
  return `报告包含${details.join("和")}，需自动重新生成或定点修复`;
}

function dedupe(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  industryResearchBlockingReasons,
  industryResearchPublicationDecision,
  normalizedReportIntegrity,
  mergeUnicodeIntegrity
};
