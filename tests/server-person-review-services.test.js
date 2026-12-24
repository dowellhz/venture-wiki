"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createServiceContainer } = require("../shared/service-container.js");
const {
  registerPersonReviewServices
} = require("../server/server-person-review-services.js");

test("server registers the Person review state behind the deferred application capability", async () => {
  const review = {
    left: { id: "person_a", title: "张刘" },
    right: { id: "person_b", title: "张刘" },
    decision: { recommendedAction: "review" }
  };
  const postgresWikiStore = {
    isEnabled: () => true,
    readPersonDuplicateReviewState: async () => ({
      reviewQueue: [review],
      summary: { queuedForReview: 1 }
    })
  };
  const container = createServiceContainer();
  registerPersonReviewServices(container, {
    appendAuditEvent: async () => {},
    now: () => "2026-10-06T00:00:00.000Z",
    runtimeRefs: { postgresWikiStore },
    stateAccess: {
      readClientStateCore: async () => ({ entries: [], drafts: [] })
    }
  });

  const service = container.get("personDuplicateReviewStateService");
  const attached = await service.attachReviewState({ entries: [] });
  assert.equal(attached.personDuplicateReviewQueue[0].id, "person_a::person_b");
  assert.equal(attached.personDuplicateReviewSummary.queuedForReview, 1);

  const missing = await service.resolveReview({ reviewId: "person_x::person_y" });
  assert.equal(missing.ok, false);
  assert.equal(missing.state.personDuplicateReviewQueue[0].id, "person_a::person_b");
});
