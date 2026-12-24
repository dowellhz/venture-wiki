"use strict";
const { createModelResultCheckpoint } = require("../../ai/model-result-checkpoint.js");

function createFundingReviewCheckpoint(options) {
  const checkpoint = createModelResultCheckpoint({ ...options, namespace: "fundingParticipantReview",
    stage: "reviewed", artifactKey: "reviews", designVersion: "funding-review-normalization-v1", validate: assertReviews });
  return checkpoint ? { ...checkpoint, reviewedAt: checkpoint.completedAt } : null;
}

function assertReviews(reviews) {
  if (!Array.isArray(reviews) || reviews.some(review => !review?.eventId
    || !["accept", "repair", "reject"].includes(review.decision))) throw new Error("融资复审 checkpoint 结果无效");
}

module.exports = { createFundingReviewCheckpoint };
