"use strict";

const {
  readSourceBody
} = require("../../shared-company/company-source-identity-service.js");
const {
  canonicalizeSearchResultUrl
} = require("../../shared/search-result-url.js");

function createCompanyResearchEvidenceCoverageService({
  minReadableBodyLength = 20,
  minimumVerifiedEvidence = 1,
  minimumIndependentSources = 1
} = {}) {
  function summarize({ material = {}, pages = [], conflictedEvidenceCount = 0 } = {}) {
    const sourceRows = (Array.isArray(pages) ? pages : []).map((page) => {
      const body = readSourceBody(page);
      const accepted = page?.entityRelevance?.evidenceState === "accepted_evidence"
        || page?.entityRelevance?.decision === "accepted";
      return {
        accepted,
        readable: body.length >= minReadableBodyLength,
        url: canonicalizeSearchResultUrl(page?.url || ""),
        host: hostname(page?.url)
      };
    });
    const acceptedReadable = sourceRows.filter((item) => item.accepted && item.readable);
    const uploadedEvidenceCount = String(material.uploadedText || "").trim().length >= minReadableBodyLength
      ? 1
      : 0;
    const verifiedEvidenceCount = acceptedReadable.length + uploadedEvidenceCount;
    const evidenceUrls = unique(acceptedReadable.map((item) => item.url));
    const independentHosts = unique(acceptedReadable.map((item) => item.host));
    const independentSourceCount = independentHosts.length + uploadedEvidenceCount;
    const acceptedCount = sourceRows.filter((item) => item.accepted).length;
    const readableAcceptedCount = acceptedReadable.length;
    return {
      verifiedEvidenceCount,
      independentSourceCount,
      evidenceUrls,
      readableBodyCoverage: acceptedCount
        ? Number((readableAcceptedCount / acceptedCount).toFixed(4))
        : (uploadedEvidenceCount ? 1 : 0),
      conflictedEvidenceCount: Math.max(0, Number(conflictedEvidenceCount) || 0),
      acceptedSourceCount: acceptedCount,
      acceptedZeroBodySources: Math.max(0, acceptedCount - readableAcceptedCount),
      canStop: verifiedEvidenceCount >= minimumVerifiedEvidence
        && independentSourceCount >= minimumIndependentSources
        && (acceptedCount === 0 || readableAcceptedCount === acceptedCount)
        && Number(conflictedEvidenceCount || 0) === 0
    };
  }

  return { summarize };
}

function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function unique(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

module.exports = { createCompanyResearchEvidenceCoverageService };
