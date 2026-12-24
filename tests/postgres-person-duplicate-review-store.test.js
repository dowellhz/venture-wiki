"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresPersonDuplicateReviewStore
} = require("../storage/postgres/person/postgres-person-duplicate-review-store.js");

test("person duplicate review store atomically records a run and its pending work items", async () => {
  const calls = [];
  const store = createPostgresPersonDuplicateReviewStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ inserted: true, pending_count: 1, superseded_count: 2 }] };
    }
  });
  const result = await store.writeRun({
    runId: "person_duplicate_run_1",
    lastRunAt: "2026-10-05T00:00:00.000Z",
    lastReason: "interval",
    candidatePairs: 1,
    summary: { queuedForReview: 1 },
    reviewQueue: [{
      pairKey: "person_a::person_b",
      left: { id: "person_a" },
      right: { id: "person_b" },
      decision: { recommendedAction: "review" },
      reviewReason: "ambiguous"
    }]
  });
  assert.equal(result.ok, true);
  assert.match(calls[0].sql, /WITH inserted_run AS/);
  assert.match(calls[0].sql, /INSERT INTO wiki_person_duplicate_review_items/);
  assert.match(calls[0].sql, /status = 'superseded'/);
  assert.match(calls[0].params[9], /person_a::person_b/);
});

test("person duplicate review store rebuilds the compatibility state projection", async () => {
  const store = createPostgresPersonDuplicateReviewStore({
    query: async () => ({ rows: [{
      run_id: "run_1",
      reason: "interval",
      candidate_pairs: 2,
      summary: { queuedForReview: 99 },
      config: { enabled: true, maxPairs: 50 },
      finished_at: new Date("2026-10-05T00:00:00.000Z"),
      results: [],
      auto_merged: [],
      merge_failures: [],
      review_queue: [{ pairKey: "a::b" }],
      resolved_reviews: [{ pairKey: "c::d", action: "keep_separate" }]
    }] })
  });
  const state = await store.readState();
  assert.equal(state.runId, "run_1");
  assert.equal(state.summary.queuedForReview, 1);
  assert.deepEqual(state.reviewQueue, [{ pairKey: "a::b" }]);
  assert.equal(state.resolvedReviews[0].action, "keep_separate");
});

test("person duplicate review resolution is fenced by pending status", async () => {
  let rowCount = 1;
  const store = createPostgresPersonDuplicateReviewStore({
    query: async () => ({ rows: rowCount ? [{ pair_key: "a::b" }] : [], rowCount })
  });
  assert.equal((await store.resolveReview({
    pairKey: "a::b",
    action: "keep_separate",
    actor: "admin",
    resolvedAt: "2026-10-05T00:00:00.000Z"
  })).ok, true);
  rowCount = 0;
  const conflict = await store.resolveReview({
    pairKey: "a::b",
    action: "keep_separate",
    actor: "admin",
    resolvedAt: "2026-10-05T00:00:00.000Z"
  });
  assert.equal(conflict.conflict, true);
});
