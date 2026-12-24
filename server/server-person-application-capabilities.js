"use strict";

function createDeferredPersonDuplicateReviewPort(container) {
  const call = (method, args) => container.get("personDuplicateReviewStateService")[method](...args);
  return Object.freeze({
    readPendingReviewState: (...args) => call("readPendingReviewState", args),
    resolveReview: (...args) => call("resolveReview", args)
  });
}

module.exports = { createDeferredPersonDuplicateReviewPort };
