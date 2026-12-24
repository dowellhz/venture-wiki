"use strict";

function presentRelationEvidence(relation = {}, { includeEvidenceDetails = false } = {}) {
  const evidence = Array.isArray(relation.evidence) ? relation.evidence : [];
  if (includeEvidenceDetails) {
    return {
      ...relation,
      evidence,
      evidenceCount: evidence.length,
      evidenceRedacted: false
    };
  }
  return {
    ...relation,
    evidence: [],
    evidenceCount: evidence.length,
    evidenceRedacted: evidence.length > 0
  };
}

module.exports = { presentRelationEvidence };
