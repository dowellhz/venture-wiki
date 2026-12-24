"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateDraftActionability,
  isDraftActionable
} = require("../entry/draft-actionability-policy.js");

test("draft actionability excludes terminal and expired financing drafts", () => {
  assert.equal(isDraftActionable({ id: "archived", lifecycleStatus: "已归档" }), false);
  const result = evaluateDraftActionability({
    id: "expired",
    qualityProfile: "financing_radar",
    createdAt: "2026-08-01T00:00:00.000Z"
  }, { now: () => "2026-08-14T00:00:00.000Z" });
  assert.equal(result.actionable, false);
  assert.equal(result.reason, "review_retention_expired");
});

test("draft actionability keeps fresh drafts and expires stale documents", () => {
  assert.equal(isDraftActionable({
    id: "fresh",
    qualityProfile: "financing_radar",
    createdAt: "2026-08-12T00:00:00.000Z"
  }, { now: () => "2026-08-14T00:00:00.000Z" }), true);
  assert.equal(isDraftActionable({
    id: "report",
    qualityProfile: "prospectus_analysis",
    createdAt: "2026-08-12T00:00:00.000Z"
  }, { now: () => "2026-08-14T00:00:00.000Z" }), true);
  assert.equal(isDraftActionable({
    id: "old_report",
    type: "行业",
    createdAt: "2026-08-01T00:00:00.000Z"
  }, { now: () => "2026-08-14T00:00:00.000Z" }), false);
});
