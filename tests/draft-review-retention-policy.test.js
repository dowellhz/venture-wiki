"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateDraftReviewRetention
} = require("../entry/draft-review-retention-policy.js");

test("draft review retention expires every stale todo type after seven days", () => {
  for (const type of ["公司", "行业", "人物"]) {
    const result = evaluateDraftReviewRetention({
      id: `draft_${type}`,
      type,
      createdAt: "2026-08-01T00:00:00.000Z"
    }, { now: () => "2026-08-14T00:00:00.000Z" });
    assert.equal(result.expired, true);
    assert.equal(result.maxAgeDays, 7);
  }
});

test("draft review retention keeps fresh and undated drafts", () => {
  assert.equal(evaluateDraftReviewRetention({
    createdAt: "2026-08-12T00:00:00.000Z"
  }, { now: () => "2026-08-14T00:00:00.000Z" }).expired, false);
  assert.deepEqual(evaluateDraftReviewRetention({}, {
    now: () => "2026-08-14T00:00:00.000Z"
  }), { expired: false, undated: true, maxAgeDays: 7 });
});
