"use strict";

const { cleanCell } = require("./auto-ingest-text-utils.js");

function applyVerifiedCanonicalName(candidate = {}) {
  const correction = candidate.candidateNameCorrection || {};
  const canonicalName = cleanCell(correction.canonicalName);
  if (!hasVerifiedCanonicalName(candidate) || !canonicalName) return candidate;
  return {
    ...candidate,
    companyName: canonicalName,
    rawCompanyName: canonicalName,
    originalCompanyName: candidate.originalCompanyName
      || (candidate.companyName !== canonicalName ? candidate.companyName : "")
  };
}

function hasVerifiedCanonicalName(candidate = {}) {
  const correction = candidate.candidateNameCorrection || {};
  return ["corrected", "verified"].includes(correction.status)
    && Boolean(cleanCell(correction.canonicalName));
}

function applyVerifiedCanonicalNames(financingRadar = {}) {
  const candidates = Array.isArray(financingRadar.candidates) ? financingRadar.candidates : null;
  if (!candidates) return financingRadar;
  let changed = false;
  const canonicalCandidates = candidates.map((candidate) => {
    const canonical = applyVerifiedCanonicalName(candidate);
    if (canonical !== candidate) changed = true;
    return canonical;
  });
  return changed ? { ...financingRadar, candidates: canonicalCandidates } : financingRadar;
}

module.exports = {
  applyVerifiedCanonicalName,
  applyVerifiedCanonicalNames,
  hasVerifiedCanonicalName
};
