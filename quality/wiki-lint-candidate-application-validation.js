"use strict";

const { Result } = require("../shared/result.js");
const { validateCandidatePayload } = require("../shared/wiki-lint-candidate-registry.js");

async function validateApplicationCandidate({ candidate, findingId, payload, state, audit } = {}) {
  const validation = validateCandidatePayload(candidate.kind, candidate.payload || {});
  if (validation.ok) {
    candidate.payload = validation.payload;
    return null;
  }
  await audit.record("wiki.lint.candidate.invalid", {
    actor: payload.actor || "wiki.lint",
    findingId,
    candidateId: candidate.id || "",
    candidateKind: candidate.kind || "",
    reason: validation.error,
    issues: validation.issues || []
  });
  return Result.fail(validation.error, {
    state,
    candidateValidation: {
      candidateId: candidate.id || "",
      candidateKind: candidate.kind || "",
      issues: validation.issues || []
    }
  });
}

module.exports = {
  validateApplicationCandidate
};
