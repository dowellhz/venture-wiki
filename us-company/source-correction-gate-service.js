"use strict";

const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const { isSourceCorrectionOutdated } = require("./source-correction-evidence-revision.js");

const MIN_CURRENT_IDENTITY_CONFIRMATIONS = 2;
const MIN_CURRENT_IDENTITY_CONFIDENCE = 0.85;
const HARD_AMBIGUITY_CONFIDENCE = 0.85;

function evaluateSourceCorrectionGate(candidate = {}, decision = null) {
  const correction = candidate.sourceCorrection;
  if (!correction || typeof correction !== "object") return passedGate("not_required");
  const terminalAction = String(correction.terminalAction || "");
  if (!terminalAction || terminalAction === "ready_for_gate") return passedGate("ready_for_gate");

  if (isAcquisitionOnlyCorrection(correction) && decision?.passed === true) {
    return passedGate(
      isSourceCorrectionOutdated(candidate) ? "superseded_acquisition_gap" : "current_gate_satisfied",
      correction,
      { warning: true }
    );
  }

  const identityConfirmationCount = countCurrentIdentityConfirmations(candidate);
  if (isPolicyResolvedIdentityAmbiguity(candidate, correction, identityConfirmationCount)) {
    return passedGate("current_identity_confirmed", correction, {
      identityConfirmationCount,
      warning: true
    });
  }

  if (isSourceCorrectionOutdated(candidate)) {
    return {
      passed: false,
      blocking: true,
      code: "source_correction_refresh_required",
      diagnosis: String(correction.diagnosis || ""),
      terminalAction,
      confidence: clampConfidence(correction.confidence),
      identityConfirmationCount,
      resolution: "evidence_revision_changed",
      warning: false
    };
  }

  return {
    passed: false,
    blocking: true,
    code: sourceCorrectionBlockingCode(correction),
    diagnosis: String(correction.diagnosis || ""),
    terminalAction,
    confidence: clampConfidence(correction.confidence),
    identityConfirmationCount,
    resolution: "unresolved",
    warning: false
  };
}

function shouldHoldForSourceCorrection(candidate = {}, decision = null) {
  return !evaluateSourceCorrectionGate(candidate, decision).passed;
}

function isVerifiedInvalidSourceCorrection(sourceCorrection = null) {
  if (!sourceCorrection || typeof sourceCorrection !== "object") return false;
  const diagnosis = String(sourceCorrection.diagnosis || "");
  if (!["wrong_event", "entity_mismatch", "invalid_candidate"].includes(diagnosis)) return false;
  if (clampConfidence(sourceCorrection.confidence) < 0.9) return false;
  if (!Array.isArray(sourceCorrection.evidenceUrls)
    || !sourceCorrection.evidenceUrls.some((url) => cleanPublicUrl(url))) return false;
  if (diagnosis !== "wrong_event") return true;
  const fingerprint = sourceCorrection.eventFingerprint || {};
  return ![fingerprint.amount, fingerprint.round, fingerprint.investors]
    .some((value) => String(value || "").trim());
}

function isAcquisitionOnlyCorrection(correction = {}) {
  return ["evidence_gap", "search_noise", "fetch_blocked"].includes(String(correction.diagnosis || ""))
    && ["retry", "wait_fetch"].includes(String(correction.terminalAction || ""));
}

function isPolicyResolvedIdentityAmbiguity(candidate = {}, correction = {}, identityConfirmationCount = 0) {
  if (correction.diagnosis !== "ambiguous_identity") return false;
  if (!["retry", "wait_fetch"].includes(String(correction.terminalAction || ""))) return false;
  if (clampConfidence(correction.confidence) >= HARD_AMBIGUITY_CONFIDENCE) return false;
  if (isHighConfidenceChinaCompany(candidate)) return false;
  return hasCurrentStructuredIdentityConfirmation(candidate, MIN_CURRENT_IDENTITY_CONFIRMATIONS)
    && identityConfirmationCount >= MIN_CURRENT_IDENTITY_CONFIRMATIONS;
}

function countCurrentIdentityConfirmations(candidate = {}) {
  const normalization = resolveIdentityNormalization(candidate);
  const assessments = Array.isArray(normalization.sourceIdentityAssessments)
    ? normalization.sourceIdentityAssessments
    : [];
  return new Set(assessments
    .filter((assessment) => assessment?.sameEntity === true)
    .filter((assessment) => clampConfidence(assessment.confidence) >= MIN_CURRENT_IDENTITY_CONFIDENCE)
    .map((assessment) => cleanPublicUrl(assessment.url))
    .filter(Boolean)).size;
}

function hasCurrentStructuredIdentityConfirmation(candidate = {}, minimumConfirmations = MIN_CURRENT_IDENTITY_CONFIRMATIONS) {
  const normalization = resolveIdentityNormalization(candidate);
  if (normalization.isTargetOperatingCompany !== true) return false;
  const assessments = Array.isArray(normalization.sourceIdentityAssessments)
    ? normalization.sourceIdentityAssessments
    : [];
  const hasStrongContradiction = assessments.some((assessment) => (
    assessment?.sameEntity === false
      && clampConfidence(assessment.confidence) >= MIN_CURRENT_IDENTITY_CONFIDENCE
      && cleanPublicUrl(assessment.url)
  ));
  return !hasStrongContradiction
    && countCurrentIdentityConfirmations(normalization) >= Math.max(1, Number(minimumConfirmations || 1));
}

function resolveIdentityNormalization(candidate = {}) {
  return candidate.aiNormalization && typeof candidate.aiNormalization === "object"
    ? candidate.aiNormalization
    : candidate;
}

function sourceCorrectionBlockingCode(correction = {}) {
  const diagnosis = String(correction.diagnosis || "");
  if (diagnosis === "wrong_event" || diagnosis === "historical_event") return "funding_event_unresolved";
  if (["ambiguous_identity", "entity_mismatch", "invalid_candidate"].includes(diagnosis)) {
    return "entity_identity_unresolved";
  }
  return "source_correction_pending";
}

function passedGate(resolution, correction = {}, extra = {}) {
  return {
    passed: true,
    blocking: false,
    code: "",
    diagnosis: String(correction.diagnosis || ""),
    terminalAction: String(correction.terminalAction || ""),
    confidence: clampConfidence(correction.confidence),
    identityConfirmationCount: Number(extra.identityConfirmationCount || 0),
    resolution,
    warning: extra.warning === true
  };
}

function cleanPublicUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    if (!/^https?:$/.test(url.protocol)) return "";
    url.hash = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  HARD_AMBIGUITY_CONFIDENCE,
  MIN_CURRENT_IDENTITY_CONFIDENCE,
  MIN_CURRENT_IDENTITY_CONFIRMATIONS,
  countCurrentIdentityConfirmations,
  evaluateSourceCorrectionGate,
  hasCurrentStructuredIdentityConfirmation,
  isVerifiedInvalidSourceCorrection,
  shouldHoldForSourceCorrection
};
