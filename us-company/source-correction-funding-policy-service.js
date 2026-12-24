"use strict";

const MIN_WRONG_EVENT_CONFIDENCE = 0.85;

function applySourceCorrectionFundingPolicy({
  candidate = {},
  aiPatch = null,
  sourceCorrection = null
} = {}) {
  if (!shouldInvalidateFunding(sourceCorrection)) {
    return { candidate, aiPatch, invalidated: false };
  }
  const issue = "来源纠错确认当前材料不是融资事件，已隔离相关融资字段与证据。";
  return {
    candidate: clearFunding(candidate),
    aiPatch: aiPatch && typeof aiPatch === "object"
      ? {
        ...clearFunding(aiPatch),
        verificationIssues: mergeIssues(aiPatch.verificationIssues, issue)
      }
      : aiPatch,
    invalidated: true
  };
}

function shouldInvalidateFunding(sourceCorrection = null) {
  if (!sourceCorrection || typeof sourceCorrection !== "object") return false;
  if (sourceCorrection.diagnosis !== "wrong_event") return false;
  if (Number(sourceCorrection.confidence || 0) < MIN_WRONG_EVENT_CONFIDENCE) return false;
  if (!Array.isArray(sourceCorrection.evidenceUrls) || !sourceCorrection.evidenceUrls.some(isPublicUrl)) return false;
  const fingerprint = sourceCorrection.eventFingerprint || {};
  return ![fingerprint.amount, fingerprint.round, fingerprint.investors]
    .some((value) => String(value || "").trim());
}

function clearFunding(value = {}) {
  return {
    ...value,
    fundingAmount: "",
    fundingRound: "",
    investors: "",
    fundingDate: "",
    fundingEvents: [],
    fundingClaims: [],
    sourceBackedFundingFields: []
  };
}

function mergeIssues(values = [], issue = "") {
  return Array.from(new Set([...(Array.isArray(values) ? values : []), issue].filter(Boolean))).slice(0, 20);
}

function isPublicUrl(value = "") {
  return /^https?:\/\//i.test(String(value || "").trim());
}

module.exports = {
  MIN_WRONG_EVENT_CONFIDENCE,
  applySourceCorrectionFundingPolicy,
  shouldInvalidateFunding
};
