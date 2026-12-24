"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyIdentityReviewService
} = require("../entity-resolution/company-identity-review-service.js");

test("company identity review service exposes unresolved company matches only", async () => {
  const service = createCompanyIdentityReviewService({
    readRadarState: async () => ({
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        website: "https://acme.ai",
        status: "enriched",
        matchStatus: "linked_existing_candidate",
        matchConfidence: 0.97,
        matchCandidates: [{
          entryId: "entry_1",
          entryTitle: "Acme AI",
          score: 0.97,
          domainMatched: true,
          reasons: ["官网 domain 精确匹配"]
        }]
      }, {
        id: "candidate_2",
        nameEn: "Confirmed",
        status: "linked_existing",
        matchStatus: "linked_existing_candidate",
        matchCandidates: [{ entryId: "entry_2", score: 0.99 }]
      }, {
        id: "candidate_3",
        nameEn: "No Match",
        status: "enriched",
        matchStatus: "no_match"
      }]
    })
  });

  const reviews = await service.listPendingReviews();

  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].id, "candidate_1");
  assert.equal(reviews[0].confidence, 0.97);
  assert.equal(reviews[0].matches[0].domainMatched, true);
});
