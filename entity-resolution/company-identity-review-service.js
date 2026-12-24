"use strict";

const PENDING_MATCH_STATUSES = new Set(["linked_existing_candidate", "possible_duplicate"]);

function createCompanyIdentityReviewService({ readRadarState = async () => ({}) } = {}) {
  async function listPendingReviews() {
    const radar = await readRadarState();
    return (Array.isArray(radar?.candidates) ? radar.candidates : [])
      .filter((candidate) => PENDING_MATCH_STATUSES.has(String(candidate?.matchStatus || "")))
      .filter((candidate) => !["linked_existing", "archived", "rejected"].includes(String(candidate?.status || "")))
      .map(toIdentityReview)
      .filter((review) => review.id && review.matches.length);
  }

  return { listPendingReviews };
}

function toIdentityReview(candidate = {}) {
  const matches = (Array.isArray(candidate.matchCandidates) ? candidate.matchCandidates : [])
    .filter((match) => match?.entryId)
    .map((match) => ({
      entryId: String(match.entryId),
      entryTitle: String(match.entryTitle || match.entryId),
      score: boundedScore(match.score),
      reasons: Array.isArray(match.reasons) ? match.reasons.map(String).filter(Boolean) : [],
      domainMatched: Boolean(match.domainMatched)
    }));
  return {
    id: String(candidate.id || "").trim(),
    candidateName: String(candidate.nameEn || candidate.companyName || candidate.title || "").trim(),
    candidateUrl: String(candidate.website || candidate.sourceUrl || "").trim(),
    confidence: boundedScore(candidate.matchConfidence || matches[0]?.score),
    matchStatus: String(candidate.matchStatus || ""),
    matches,
    createdAt: candidate.updatedAt || candidate.discoveredAt || candidate.createdAt || ""
  };
}

function boundedScore(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  createCompanyIdentityReviewService,
  toIdentityReview
};
