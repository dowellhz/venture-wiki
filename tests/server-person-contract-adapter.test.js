"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonContractAdapter } = require("../server/server-person-contract-adapter.js");

test("Person contract adapter maps review state, attachment and resolution", async () => {
  const requests = [];
  const adapter = createPersonContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        requests.push(request);
        if (request.kind === "query") {
          return {
            reviewQueue: [{ id: "person_a::person_b" }],
            summary: { queuedForReview: 1 }
          };
        }
        return { ok: true };
      }
    }
  });

  assert.deepEqual(await adapter.listPendingReviews(), [{ id: "person_a::person_b" }]);
  assert.deepEqual(await adapter.attachReviewState({ entries: [] }), {
    entries: [],
    personDuplicateReviewQueue: [{ id: "person_a::person_b" }],
    personDuplicateReviewSummary: { queuedForReview: 1 }
  });
  assert.deepEqual(await adapter.resolveReview({
    reviewId: "person_a::person_b",
    action: "keep_separate"
  }), { ok: true });
  assert.deepEqual(requests.map(({ kind, name }) => ({ kind, name })), [
    { kind: "query", name: "person.duplicate-review.pending" },
    { kind: "query", name: "person.duplicate-review.pending" },
    { kind: "command", name: "person.duplicate-review.resolve" }
  ]);
});

test("Person contract adapter fails closed without a catalog", () => {
  assert.throws(() => createPersonContractAdapter(), /catalog is required/);
});
