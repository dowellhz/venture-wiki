"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPersonDuplicateReviewStateService
} = require("../person/services/person-duplicate-review-state-service.js");

test("person duplicate review resolution uses the dedicated repository", async () => {
  const calls = [];
  const store = {
    readPersonDuplicateReviewState: async () => ({
      summary: { queuedForReview: 1 },
      reviewQueue: [{
        pairKey: "person_a::person_b",
        left: { id: "person_a", title: "张刘" },
        right: { id: "person_b", title: "张刘" },
        decision: { recommendedAction: "review" }
      }],
      resolvedReviews: []
    }),
    resolvePersonDuplicateReviewItem: async (payload) => {
      calls.push(payload);
      return { ok: true };
    },
    writeAppStateValue: async () => { throw new Error("app state must not be written"); }
  };
  const service = createPersonDuplicateReviewStateService({
    postgresWikiStore: store,
    readClientStateForResponse: async () => ({ entries: [] })
  });
  const pending = await service.readPendingReviewState();
  const result = await service.resolveReview({
    reviewId: "person_a::person_b",
    action: "keep_separate",
    actor: "admin"
  });
  assert.equal(pending.reviewQueue[0].id, "person_a::person_b");
  assert.deepEqual(pending.summary, { queuedForReview: 1 });
  assert.equal(result.ok, true);
  assert.equal(calls[0].pairKey, "person_a::person_b");
  assert.equal(calls[0].action, "keep_separate");
});
