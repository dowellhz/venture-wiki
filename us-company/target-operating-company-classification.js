"use strict";

function resolveTargetOperatingCompany(value = {}) {
  if (typeof value.isTargetOperatingCompany === "boolean") {
    return value.isTargetOperatingCompany;
  }
  if (value.isUsCompany !== false) return true;
  if (hasExplicitTargetRejectionIssue(value.verificationIssues)) return false;
  return hasSupportedBusinessDefinition(value);
}

function hasSupportedBusinessDefinition(value = {}) {
  const assessment = value.positioningAssessment && typeof value.positioningAssessment === "object"
    ? value.positioningAssessment
    : {};
  const evidenceUrls = [
    ...(Array.isArray(assessment.evidenceUrls) ? assessment.evidenceUrls : []),
    ...(Array.isArray(value.relevantSourceUrls) ? value.relevantSourceUrls : [])
  ].filter(Boolean);
  return assessment.kind === "business_definition"
    && Number(assessment.confidence || value.confidence || 0) >= 0.7
    && evidenceUrls.length > 0;
}

function hasExplicitTargetRejectionIssue(value = []) {
  const text = (Array.isArray(value) ? value : [value]).filter(Boolean).join(" ");
  return /非目标公司|不是目标公司|非运营公司|不是运营公司|非企业融资|投资机构募基金|基金募资|融资主体不清|AI\s*整理判断为非目标公司|无法确认[^。；;]{0,80}(?:真实运营公司|目标公司|同一家公司|企业实体)|名称混淆|公司名不确定|来源无关|可能与[^。；;]{0,40}相关/.test(text);
}

module.exports = {
  hasExplicitTargetRejectionIssue,
  hasSupportedBusinessDefinition,
  resolveTargetOperatingCompany
};
