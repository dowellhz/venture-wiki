"use strict";

const MIN_CHINA_COMPANY_CONFIDENCE = 0.9;

function isHighConfidenceChinaCompany(candidate = {}) {
  if (candidate.chinaCompanyReviewStatus === "false_positive") return false;
  const classification = candidate.chinaCompanyClassification || candidate.aiNormalization || candidate;
  if (classification.isChineseCompany !== true) return false;
  const confidence = Number(classification.chinaCompanyConfidence || 0);
  if (confidence < MIN_CHINA_COMPANY_CONFIDENCE) return false;
  const evidenceUrls = uniqueUrls(classification.chinaCompanyEvidenceUrls);
  const strongUrls = new Set(uniqueUrls(candidate.strongSourceUrls || candidate.aiNormalization?.strongSourceUrls));
  return evidenceUrls.length >= 2 || evidenceUrls.some((url) => strongUrls.has(url));
}

function buildChinaCompanyClassificationMetrics(candidates = []) {
  const items = Array.isArray(candidates) ? candidates : [];
  const classified = items.filter((candidate) => candidate.isChineseCompany === true || candidate.aiNormalization?.isChineseCompany === true);
  const reviewed = classified.filter((candidate) => ["confirmed", "false_positive"].includes(candidate.chinaCompanyReviewStatus));
  const confirmed = reviewed.filter((candidate) => candidate.chinaCompanyReviewStatus === "confirmed").length;
  const falsePositive = reviewed.filter((candidate) => candidate.chinaCompanyReviewStatus === "false_positive").length;
  const hasReviewedSamples = reviewed.length > 0;
  return {
    classified: classified.length,
    archived: items.filter((candidate) => candidate.status === "archived_china_company").length,
    reviewed: reviewed.length,
    confirmed,
    falsePositive,
    accuracy: hasReviewedSamples ? toRate(confirmed, reviewed.length) : null,
    falsePositiveRate: hasReviewedSamples ? toRate(falsePositive, reviewed.length) : null,
    hasReviewedSamples
  };
}

function toRate(count, total) {
  return Number((count / total).toFixed(4));
}

function buildChinaCompanyClassification(value = {}) {
  return {
    isChineseCompany: value.isChineseCompany === true,
    chinaCompanyConfidence: clampConfidence(value.chinaCompanyConfidence),
    chinaCompanyEvidenceUrls: uniqueUrls(value.chinaCompanyEvidenceUrls).slice(0, 10),
    chinaCompanyReason: String(value.chinaCompanyReason || "").replace(/\s+/g, " ").trim().slice(0, 240)
  };
}

function uniqueUrls(values = []) {
  const array = Array.isArray(values) ? values : [];
  return Array.from(new Set(array.map(cleanUrl).filter(Boolean)));
}

function cleanUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return /^https?:$/.test(url.protocol) ? url.toString().replace(/\/$/, "") : "";
  } catch {
    return "";
  }
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, Number(number.toFixed(2))));
}

module.exports = {
  MIN_CHINA_COMPANY_CONFIDENCE,
  buildChinaCompanyClassification,
  buildChinaCompanyClassificationMetrics,
  isHighConfidenceChinaCompany
};
