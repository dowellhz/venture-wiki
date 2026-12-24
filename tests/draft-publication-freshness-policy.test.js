"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateDraftPublicationFreshness
} = require("../entry/draft-publication-freshness-policy.js");

const NOW = "2026-08-14T00:00:00.000Z";

test("financing radar drafts expire against the publication max age without extending on update", () => {
  const result = evaluateDraftPublicationFreshness({
    qualityProfile: "financing_radar",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-13T23:00:00.000Z"
  }, {
    financingRadarPublicationMaxAgeDays: 7,
    now: NOW
  });

  assert.equal(result.timeSensitive, true);
  assert.equal(result.expired, true);
  assert.equal(result.publishable, false);
  assert.equal(result.expiresAt, "2026-08-08T00:00:00.000Z");
  assert.match(result.reason, /超过 7 天发布窗口/);
});

test("fresh financing radar drafts remain publishable", () => {
  const result = evaluateDraftPublicationFreshness({
    qualityProfile: "financing_radar",
    createdAt: "2026-08-10T00:00:00.000Z"
  }, {
    financingRadarPublicationMaxAgeDays: 7,
    now: NOW
  });

  assert.equal(result.expired, false);
  assert.equal(result.publishable, true);
});

test("long-lived documents do not inherit the financing publication window", () => {
  const result = evaluateDraftPublicationFreshness({
    qualityProfile: "prospectus_analysis",
    createdAt: "2025-01-01T00:00:00.000Z"
  }, {
    financingRadarPublicationMaxAgeDays: 7,
    now: NOW
  });

  assert.deepEqual(result, { timeSensitive: false, expired: false, publishable: true });
});

test("legacy undated financing drafts are retained instead of guessed stale", () => {
  const result = evaluateDraftPublicationFreshness({ qualityProfile: "financing_radar" }, {
    financingRadarPublicationMaxAgeDays: 7,
    now: NOW
  });

  assert.equal(result.undated, true);
  assert.equal(result.expired, false);
  assert.equal(result.publishable, true);
});
