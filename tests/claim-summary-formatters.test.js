const assert = require("node:assert/strict");
const test = require("node:test");
const { formatClaimSummary, normalizeSummary } = require("../shared/claim-summary-formatters.js");

test("claim summary formatter reports empty summaries", () => {
  const formatted = formatClaimSummary(null);

  assert.equal(formatted.status, "empty");
  assert.equal(formatted.severity, "neutral");
});

test("claim summary formatter prioritizes conflicted claims", () => {
  const formatted = formatClaimSummary({
    total: 4,
    accepted: 2,
    conflicted: 1,
    pending: 1,
    withSources: 3,
    withoutSources: 1,
    coverageRatio: 0.75
  });

  assert.equal(formatted.status, "conflicted");
  assert.equal(formatted.severity, "danger");
  assert.match(formatted.detail, /2\/4 已确认/);
});

test("claim summary formatter marks pending or sourceless claims for review", () => {
  assert.equal(formatClaimSummary({
    total: 2,
    accepted: 1,
    pending: 1,
    withSources: 2,
    coverageRatio: 1
  }).status, "review_required");

  assert.equal(formatClaimSummary({
    total: 2,
    accepted: 2,
    withoutSources: 1,
    coverageRatio: 0.5
  }).status, "review_required");
});

test("claim summary formatter reports verified when all claims are covered", () => {
  const formatted = formatClaimSummary({
    total: 3,
    accepted: 3,
    withSources: 3,
    coverageRatio: 1
  });

  assert.equal(formatted.status, "verified");
  assert.equal(formatted.severity, "success");
});

test("claim summary formatter normalizes invalid numbers", () => {
  const normalized = normalizeSummary({ total: -1, accepted: "2.9", coverageRatio: 2 });

  assert.equal(normalized.total, 0);
  assert.equal(normalized.accepted, 2);
  assert.equal(normalized.coverageRatio, 1);
});
