"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/person-duplicate-review-action-controller.js");

test("person duplicate review action clears the resolved item only after server success", async () => {
  let state = { personDuplicateReviewQueue: [{ id: "person_a::person_b" }] };
  const events = [];
  const controller = create({
    apiBase: "/",
    apiClient: {
      postJson: async (url, body) => {
        events.push(["request", url, body]);
        return { ok: true, state: { personDuplicateReviewQueue: [] } };
      }
    },
    getReviews: () => state.personDuplicateReviewQueue,
    setState: (next) => { state = next; },
    setBackendAvailable: (available) => events.push(["backend", available]),
    onResolved: (reviewId) => events.push(["resolved", reviewId]),
    selectExistingOrFirstVisibleItem: (reviewId) => events.push(["select", reviewId]),
    render: () => events.push(["render"]),
    alertUser: (message) => assert.fail(message)
  });

  await controller.reject("person_a::person_b");

  assert.deepEqual(state.personDuplicateReviewQueue, []);
  assert.deepEqual(events, [
    ["request", "/api/person-duplicate-reviews/keep-separate", { reviewId: "person_a::person_b" }],
    ["backend", true],
    ["resolved", "person_a::person_b"],
    ["select", "person_a::person_b"],
    ["render"]
  ]);
});

test("person duplicate review action preserves the item when the server rejects it", async () => {
  const state = { personDuplicateReviewQueue: [{ id: "person_a::person_b" }] };
  const resolved = [];
  const alerts = [];
  const controller = create({
    apiBase: "/",
    apiClient: { postJson: async () => ({ ok: false, error: "保存失败" }) },
    getReviews: () => state.personDuplicateReviewQueue,
    setState: () => assert.fail("失败时不应清空当前状态"),
    onResolved: (reviewId) => resolved.push(reviewId),
    alertUser: (message) => alerts.push(message)
  });

  await controller.reject("person_a::person_b");

  assert.deepEqual(resolved, []);
  assert.deepEqual(alerts, ["保存失败"]);
  assert.equal(state.personDuplicateReviewQueue.length, 1);
});
