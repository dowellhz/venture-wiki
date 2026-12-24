"use strict";

const { createDerivedArtifactDescriptor } = require("../shared/derived-artifact-model.js");

const SOURCE_CORRECTION_EVIDENCE_VERSION = 1;

function buildSourceCorrectionEvidenceDescriptor(candidate = {}) {
  const normalization = candidate.aiNormalization && typeof candidate.aiNormalization === "object"
    ? candidate.aiNormalization
    : {};
  return createDerivedArtifactDescriptor({
    artifactType: "us-company-source-correction-evidence",
    transformKey: "current-candidate-evidence",
    transformVersion: SOURCE_CORRECTION_EVIDENCE_VERSION,
    dependencies: {
      companyName: cleanText(candidate.nameEn || candidate.companyName),
      confidence: clampConfidence(candidate.confidence),
      funding: buildFundingSnapshot(candidate, normalization),
      positioning: buildPositioningSnapshot(candidate, normalization),
      sourceUrls: collectEvidenceUrls(candidate, normalization),
      identityAssessments: collectIdentityAssessments(normalization),
      isTargetOperatingCompany: normalization.isTargetOperatingCompany === true
    }
  });
}

function stampSourceCorrectionEvidenceRevision(sourceCorrection = null, candidate = {}) {
  if (!sourceCorrection || typeof sourceCorrection !== "object") return sourceCorrection;
  const descriptor = buildSourceCorrectionEvidenceDescriptor(candidate);
  return {
    ...sourceCorrection,
    evidenceRevision: descriptor.revision,
    evidenceRevisionVersion: SOURCE_CORRECTION_EVIDENCE_VERSION
  };
}

function isSourceCorrectionOutdated(candidate = {}) {
  const correction = candidate.sourceCorrection;
  if (!correction || typeof correction !== "object") return false;
  if (correction.terminalAction === "ready_for_gate") return false;
  if (!correction.evidenceRevision) return correction.terminalAction !== "archive_invalid";
  return correction.evidenceRevision !== buildSourceCorrectionEvidenceDescriptor(candidate).revision;
}

function buildFundingSnapshot(candidate = {}, normalization = {}) {
  const directEvents = asArray(candidate.fundingEvents);
  const normalizedEvents = asArray(normalization.fundingEvents);
  return {
    amount: cleanValue(candidate.fundingAmount),
    round: cleanValue(candidate.fundingRound),
    investors: cleanValue(candidate.investors),
    date: cleanValue(candidate.fundingDate),
    events: [...directEvents, ...normalizedEvents].map(normalizeFundingEvent).filter(hasFundingEventValue)
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
  };
}

function buildPositioningSnapshot(candidate = {}, normalization = {}) {
  const assessment = candidate.positioningAssessment || normalization.positioningAssessment || {};
  return {
    kind: cleanText(assessment.kind),
    confidence: clampConfidence(assessment.confidence),
    oneLiner: cleanText(candidate.oneLinerEn || candidate.oneLinerZh || normalization.oneLinerEn || normalization.oneLinerZh)
  };
}

function collectEvidenceUrls(candidate = {}, normalization = {}) {
  return uniqueSorted([
    candidate.sourceUrl,
    ...asArray(candidate.sourceUrls),
    ...asArray(normalization.relevantSourceUrls),
    ...asArray(candidate.sourceEvidence).filter((item) => !item?.blocked).map((item) => item?.sourceUrl),
    ...asArray(candidate.fundingEvents).map((item) => item?.sourceUrl),
    ...asArray(candidate.positioningAssessment?.evidenceUrls),
    ...asArray(normalization.positioningAssessment?.evidenceUrls)
  ].map(normalizePublicUrl).filter(Boolean));
}

function collectIdentityAssessments(normalization = {}) {
  return (Array.isArray(normalization.sourceIdentityAssessments) ? normalization.sourceIdentityAssessments : [])
    .map((item) => ({
      url: normalizePublicUrl(item?.url),
      sameEntity: typeof item?.sameEntity === "boolean" ? item.sameEntity : null,
      confidence: clampConfidence(item?.confidence)
    }))
    .filter((item) => item.url)
    .sort((left, right) => left.url.localeCompare(right.url));
}

function normalizeFundingEvent(event = {}) {
  return {
    date: cleanValue(event.date || event.fundingDate),
    round: cleanValue(event.round || event.stage || event.fundingRound),
    amount: cleanValue(event.amount || event.fundingAmount),
    investors: cleanValue(event.investors),
    sourceUrl: normalizePublicUrl(event.sourceUrl)
  };
}

function hasFundingEventValue(event = {}) {
  return Boolean(event.date || event.round || event.amount || event.investors || event.sourceUrl);
}

function cleanValue(value) {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean).sort();
  if (value && typeof value === "object") return cleanText(value.name || value.value);
  return cleanText(value);
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizePublicUrl(value = "") {
  try {
    const url = new URL(cleanText(value));
    if (!/^https?:$/.test(url.protocol)) return "";
    url.hash = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function uniqueSorted(values = []) {
  return Array.from(new Set(values)).sort();
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  SOURCE_CORRECTION_EVIDENCE_VERSION,
  buildSourceCorrectionEvidenceDescriptor,
  isSourceCorrectionOutdated,
  stampSourceCorrectionEvidenceRevision
};
