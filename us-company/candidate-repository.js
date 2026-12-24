"use strict";

const { Result } = require("../shared/result.js");

function createUsCompanyCandidateRepository({
  candidateStore,
  fallbackRepository,
  allowSnapshotFallback = true
} = {}) {
  if (candidateStore?.readUsCompanyRadarCandidate && candidateStore?.commitUsCompanyRadarCandidate) {
    return {
      findById: (candidateId) => candidateStore.readUsCompanyRadarCandidate(candidateId),
      save: (candidate, options) => candidateStore.commitUsCompanyRadarCandidate(candidate, options)
    };
  }
  if (!allowSnapshotFallback) return createUnavailableCandidateRepository();
  if (!fallbackRepository?.findById || !fallbackRepository?.save) {
    throw new TypeError("US candidate repository port is unavailable");
  }
  return fallbackRepository;
}

function createUnavailableCandidateRepository() {
  const unavailable = () => Result.fail("US candidate repository is unavailable", {
    code: "US_CANDIDATE_REPOSITORY_UNAVAILABLE",
    retryable: false
  });
  return { findById: unavailable, save: unavailable };
}

module.exports = { createUsCompanyCandidateRepository };
