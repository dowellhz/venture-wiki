"use strict";

function createPersonContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Person application module catalog is required");
  }
  const execute = (kind, name, message = {}) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message
  });
  const readPendingReviewState = () => execute(
    "query", "person.duplicate-review.pending"
  );
  return Object.freeze({
    readPendingReviewState,
    async listPendingReviews() {
      const result = await readPendingReviewState();
      return Array.isArray(result?.reviewQueue) ? result.reviewQueue : [];
    },
    resolveReview: (message) => execute("command", "person.duplicate-review.resolve", message),
    async attachReviewState(state = {}) {
      const result = await readPendingReviewState();
      return {
        ...state,
        personDuplicateReviewQueue: Array.isArray(result?.reviewQueue) ? result.reviewQueue : [],
        personDuplicateReviewSummary: result?.summary || null
      };
    }
  });
}

module.exports = { createPersonContractAdapter };
