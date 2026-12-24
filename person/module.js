"use strict";

const { defineApplicationModule } = require("../core/application-module.js");

const PERSON_MODULE_CAPABILITIES = Object.freeze({
  DUPLICATE_REVIEW: "person.duplicate-review",
  SERVICE: "person.contract-service"
});

function createPersonModule() {
  const capability = PERSON_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "person",
    version: "1",
    requires: [capability.DUPLICATE_REVIEW],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "person.duplicate-review.pending", version: 1, role: "handles" },
      { kind: "command", name: "person.duplicate-review.resolve", version: 1, role: "handles" }
    ],
    create: (context) => {
      const duplicateReview = assertDuplicateReviewPort(context[capability.DUPLICATE_REVIEW]);
      const service = Object.freeze({
        readPendingDuplicateReviews: () => duplicateReview.readPendingReviewState(),
        resolveDuplicateReview: (message) => duplicateReview.resolveReview(message)
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          {
            kind: "query",
            name: "person.duplicate-review.pending",
            version: 1,
            handler: service.readPendingDuplicateReviews
          },
          {
            kind: "command",
            name: "person.duplicate-review.resolve",
            version: 1,
            handler: service.resolveDuplicateReview
          }
        ]
      };
    }
  });
}

function assertDuplicateReviewPort(port) {
  for (const method of ["readPendingReviewState", "resolveReview"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Person duplicate review port unavailable: ${method}`);
    }
  }
  return port;
}

module.exports = { PERSON_MODULE_CAPABILITIES, createPersonModule };
